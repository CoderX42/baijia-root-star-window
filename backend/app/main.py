from __future__ import annotations

import json
from contextlib import asynccontextmanager
from io import BytesIO
from pathlib import Path

import jieba
from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from opencc import OpenCC
from pydantic import BaseModel, ConfigDict
from pypinyin import Style, lazy_pinyin
from reportlab.lib.pagesizes import A4
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.pdfgen import canvas
from sqlalchemy import Boolean, Integer, JSON, String, Text, create_engine, func, select
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker

BASE_DIR = Path(__file__).resolve().parents[1]
DATA_FILE = Path(__file__).resolve().parent / 'data' / 'surnames_seed.json'
DATABASE_URL = f"sqlite:///{BASE_DIR / 'baijiaxing.db'}"

engine = create_engine(DATABASE_URL, connect_args={'check_same_thread': False}, future=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)
opencc_t2s = OpenCC('t2s')
pdfmetrics.registerFont(UnicodeCIDFont('STSong-Light'))


class Base(DeclarativeBase):
    pass


class Surname(Base):
    __tablename__ = 'surnames'

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    surname_simplified: Mapped[str] = mapped_column(String(32), unique=True, index=True)
    surname_traditional: Mapped[str] = mapped_column(String(32), index=True)
    pinyin: Mapped[str] = mapped_column(String(128), index=True)
    stroke_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    radical: Mapped[str | None] = mapped_column(String(16), nullable=True)
    is_compound: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    origin_summary: Mapped[str] = mapped_column(Text)
    junwang: Mapped[list[str]] = mapped_column(JSON, default=list)
    tanghao: Mapped[list[str]] = mapped_column(JSON, default=list)
    famous_people: Mapped[list[dict]] = mapped_column(JSON, default=list)
    migration_history: Mapped[list[dict]] = mapped_column(JSON, default=list)
    modern_distribution: Mapped[list[dict]] = mapped_column(JSON, default=list)
    baijiaxing_order: Mapped[int] = mapped_column(Integer, index=True)
    population_rank: Mapped[int | None] = mapped_column(Integer, nullable=True)
    variant_chars: Mapped[list[str]] = mapped_column(JSON, default=list)
    related_surnames: Mapped[list[str]] = mapped_column(JSON, default=list)


class FamousPerson(BaseModel):
    name: str
    dynasty: str | None = None
    description: str | None = None


class MigrationStep(BaseModel):
    era: str
    description: str


class DistributionPoint(BaseModel):
    region: str
    value: int


class SurnameRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    surname_simplified: str
    surname_traditional: str
    pinyin: str
    stroke_count: int | None = None
    radical: str | None = None
    is_compound: bool
    origin_summary: str
    junwang: list[str]
    tanghao: list[str]
    famous_people: list[FamousPerson]
    migration_history: list[MigrationStep]
    modern_distribution: list[DistributionPoint]
    baijiaxing_order: int
    population_rank: int | None = None
    variant_chars: list[str]
    related_surnames: list[str]


class PagedSurnames(BaseModel):
    items: list[SurnameRead]
    total: int
    page: int
    page_size: int


class SearchResponse(BaseModel):
    query: str
    mode: str
    items: list[SurnameRead]


class FamilyMember(BaseModel):
    id: str
    parentId: str | None = None
    name: str
    relation: str
    generation: int


class FamilyTreeTemplate(BaseModel):
    surname: str
    nodes: list[FamilyMember]


class FamilyTreeRequest(BaseModel):
    surname: str
    members: list[FamilyMember]


class OcrResult(BaseModel):
    extractedText: str
    nodes: list[FamilyMember]


class GameQuestion(BaseModel):
    id: str
    clue: str
    answer: str
    options: list[str]
    explanation: str


def simplified(value: str) -> str:
    return opencc_t2s.convert(value)


def guessed_pinyin(name: str) -> str:
    overrides = {
        '乐': 'yue4',
        '樂': 'yue4',
        '单': 'shan4',
        '單': 'shan4',
        '解': 'xie4',
        '仇': 'qiu2',
        '区': 'ou1',
        '區': 'ou1',
        '查': 'zha1',
        '繁': 'po2',
        '於': 'yu1',
    }
    if name in overrides:
        return overrides[name]
    return ' '.join(lazy_pinyin(name, style=Style.TONE3, strict=False))


def default_distribution(name: str, offset: int) -> list[dict]:
    regions = ['河南', '山东', '河北', '江苏', '浙江', '湖南', '湖北', '广东']
    base = (sum(ord(char) for char in name) + offset * 7) % len(regions)
    values = [62, 55, 49, 41, 35]
    return [
        {'region': regions[(base + index) % len(regions)], 'value': values[index]}
        for index in range(5)
    ]


def load_seed_data() -> list[dict]:
    return json.loads(DATA_FILE.read_text(encoding='utf-8'))


def seed_database() -> None:
    with SessionLocal() as session:
        exists = session.scalar(select(Surname.id).limit(1))
        if exists:
            return
        session.add_all(Surname(**record) for record in load_seed_data())
        session.commit()


def find_surname(session: Session, surname_id: str) -> Surname:
    if surname_id.isdigit():
      record = session.get(Surname, int(surname_id))
    else:
      record = session.scalars(
          select(Surname).where(
              or_(
                  Surname.surname_simplified == simplified(surname_id),
                  Surname.surname_traditional == surname_id,
              )
          )
      ).first()
    if record is None:
      raise HTTPException(status_code=404, detail='未找到对应姓氏')
    return record


def search_records(session: Session, query: str, mode: str) -> list[Surname]:
    keyword = query.strip()
    if not keyword:
        return session.scalars(select(Surname).order_by(Surname.baijiaxing_order).limit(20)).all()

    normalized = simplified(keyword)
    pinyin_query = keyword.lower()
    semantic_tokens = [token for token in jieba.cut(keyword) if token.strip()]
    all_records = session.scalars(select(Surname).order_by(Surname.baijiaxing_order)).all()

    def matches(record: Surname) -> bool:
        haystack = ' '.join(
            [
                record.surname_simplified,
                record.surname_traditional,
                record.pinyin,
                record.origin_summary,
                ' '.join(record.junwang),
                ' '.join(record.tanghao),
                ' '.join(record.related_surnames),
            ]
        ).lower()
        if mode == 'exact':
            return (
                record.surname_simplified == normalized
                or record.surname_traditional == keyword
                or record.pinyin.lower() == pinyin_query
            )
        if mode == 'prefix':
            return (
                record.surname_simplified.startswith(normalized)
                or record.surname_traditional.startswith(keyword)
                or record.pinyin.lower().startswith(pinyin_query)
            )
        if mode == 'semantic':
            return keyword.lower() in haystack or any(token.lower() in haystack for token in semantic_tokens)
        return (
            normalized.lower() in record.surname_simplified.lower()
            or keyword.lower() in record.surname_traditional.lower()
            or pinyin_query in record.pinyin.lower()
            or keyword.lower() in haystack
        )

    return [record for record in all_records if matches(record)][:20]


@asynccontextmanager
async def lifespan(_: FastAPI):
    Base.metadata.create_all(bind=engine)
    seed_database()
    yield


app = FastAPI(title='百家姓星云 API', lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=['http://localhost:5173', 'http://127.0.0.1:5173'],
    allow_credentials=True,
    allow_methods=['*'],
    allow_headers=['*'],
)


@app.get('/health')
def health() -> dict:
    return {'status': 'ok'}


@app.get('/api/surnames', response_model=PagedSurnames)
def list_surnames(
    page: int = Query(1, ge=1),
    page_size: int = Query(24, ge=1, le=100),
    is_compound: bool | None = None,
) -> PagedSurnames:
    with SessionLocal() as session:
        filters = []
        if is_compound is not None:
            filters.append(Surname.is_compound == is_compound)

        count_stmt = select(func.count(Surname.id))
        data_stmt = select(Surname)
        for item in filters:
            count_stmt = count_stmt.where(item)
            data_stmt = data_stmt.where(item)

        total = session.scalar(count_stmt) or 0
        items = session.scalars(
            data_stmt.order_by(Surname.baijiaxing_order).offset((page - 1) * page_size).limit(page_size)
        ).all()
        return PagedSurnames(items=items, total=total, page=page, page_size=page_size)


@app.get('/api/surnames/random', response_model=SurnameRead)
def random_surname() -> Surname:
    with SessionLocal() as session:
        record = session.scalars(select(Surname).order_by(func.random()).limit(1)).first()
        if record is None:
            raise HTTPException(status_code=404, detail='暂无姓氏数据')
        return record


@app.get('/api/surnames/{surname_id}', response_model=SurnameRead)
def get_surname(surname_id: str) -> Surname:
    with SessionLocal() as session:
        return find_surname(session, surname_id)


@app.get('/api/surnames/{surname_id}/distribution', response_model=list[dict])
def get_distribution(surname_id: str) -> list[dict]:
    with SessionLocal() as session:
        record = find_surname(session, surname_id)
        return sorted(record.modern_distribution, key=lambda item: item['value'], reverse=True)


@app.get('/api/search', response_model=SearchResponse)
def search(
    q: str = Query('', description='检索关键字'),
    mode: str = Query('fuzzy', pattern='^(exact|fuzzy|prefix|semantic)$'),
) -> SearchResponse:
    with SessionLocal() as session:
        items = search_records(session, q, mode)
        return SearchResponse(query=q, mode=mode, items=items)


@app.get('/api/family-tree/template', response_model=FamilyTreeTemplate)
def family_tree_template(surname: str = Query('赵')) -> FamilyTreeTemplate:
    return FamilyTreeTemplate(
        surname=surname,
        nodes=[
            {'id': 'root', 'name': f'{surname}先祖', 'relation': '始迁祖', 'generation': 1},
            {'id': 'father', 'parentId': 'root', 'name': f'{surname}承德', 'relation': '二世祖', 'generation': 2},
            {'id': 'current', 'parentId': 'father', 'name': f'{surname}明远', 'relation': '三世祖', 'generation': 3},
        ],
    )


@app.post('/api/family-tree')
def save_family_tree(payload: FamilyTreeRequest) -> dict:
    return {'message': f'已接收 {payload.surname} 氏家谱，共 {len(payload.members)} 位成员。'}


@app.post('/api/family-tree/export')
def export_family_tree(payload: FamilyTreeRequest) -> StreamingResponse:
    buffer = BytesIO()
    pdf = canvas.Canvas(buffer, pagesize=A4)
    pdf.setFont('STSong-Light', 16)
    pdf.drawString(40, 800, f'{payload.surname}氏家谱导出')
    pdf.setFont('STSong-Light', 11)
    y = 770
    for member in payload.members:
        pdf.drawString(40, y, f'第{member.generation}世 {member.relation}：{member.name}')
        y -= 22
        if y < 60:
            pdf.showPage()
            pdf.setFont('STSong-Light', 11)
            y = 800
    pdf.save()
    buffer.seek(0)
    return StreamingResponse(
        buffer,
        media_type='application/pdf',
        headers={'Content-Disposition': f'attachment; filename={payload.surname}_family_tree.pdf'},
    )


@app.post('/api/family-tree/ocr', response_model=OcrResult)
async def ocr_family_tree(file: UploadFile = File(...)) -> OcrResult:
    surname = Path(file.filename or 'genealogy.png').stem[:1] or '赵'
    return OcrResult(
        extractedText=f'模拟 OCR 识别完成：{file.filename or "genealogy.png"}',
        nodes=[
            {'id': 'root', 'name': f'{surname}先祖', 'relation': '始迁祖', 'generation': 1},
            {'id': 'father', 'parentId': 'root', 'name': f'{surname}承德', 'relation': '二世祖', 'generation': 2},
            {'id': 'self', 'parentId': 'father', 'name': f'{surname}明远', 'relation': '三世祖', 'generation': 3},
        ],
    )


GAME_QUESTIONS = [
    {
        'id': 'q1',
        'clue': '堂号为“三槐堂”，并与书法名家王羲之有关，对应哪个姓氏？',
        'answer': '王',
        'options': ['王', '赵', '周', '郑'],
        'explanation': '王姓传统堂号中有三槐堂，且王羲之是著名代表人物。',
    },
    {
        'id': 'q2',
        'clue': '《百家姓》起句中的第一个姓氏是？',
        'answer': '赵',
        'options': ['赵', '钱', '孙', '李'],
        'explanation': '《百家姓》以“赵钱孙李”开篇。',
    },
    {
        'id': 'q3',
        'clue': '下列哪个是最常见的文化知名复姓之一？',
        'answer': '欧阳',
        'options': ['欧阳', '田', '韩', '梁'],
        'explanation': '欧阳为《百家姓》中知名复姓，代表人物如欧阳修。',
    },
    {
        'id': 'q4',
        'clue': '哪个姓氏在姓氏读音中常读 xie4？',
        'answer': '解',
        'options': ['乐', '查', '解', '区'],
        'explanation': '解作为姓氏时常读 xie4。',
    },
    {
        'id': 'q5',
        'clue': '“武侯堂”最容易让人联想到哪个复姓？',
        'answer': '诸葛',
        'options': ['司马', '诸葛', '慕容', '上官'],
        'explanation': '诸葛亮使诸葛姓与武侯堂高度关联。',
    },
]


@app.get('/api/game/questions', response_model=list[GameQuestion])
def game_questions(limit: int = Query(5, ge=1, le=20)) -> list[GameQuestion]:
    return [GameQuestion(**question) for question in GAME_QUESTIONS[:limit]]
