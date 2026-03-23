# 百家姓星云

百家姓星云是一个围绕中华姓氏文化数字化落地构建的全栈项目，提供姓氏检索、文化展示、分布热力、家谱模板与互动游戏等能力。

## 技术栈

- 前端：React 19 + TypeScript + Vite + Ant Design + Tailwind CSS + ECharts + React Flow
- 后端：FastAPI + SQLAlchemy + SQLite + pypinyin + OpenCC + jieba

## 目录

- `frontend/`：前端应用
- `backend/`：后端 API、数据库与种子数据
- `data/raw/`：原始姓氏清单与导出资源

## 本地启动

### 前端

```bash
cd frontend
npm install
npm run dev
```

### 后端

```bash
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app.main:app --reload
```

### 数据校验

```bash
cd backend
.venv/bin/python scripts/validate_seed.py
```

### 容器启动

```bash
docker compose up --build
```

## 当前能力

- 489 条姓氏种子数据（411 单姓、78 复姓）
- 姓氏列表、详情、随机推荐与多模式检索 API
- 首页姓氏云图、检索面板与推荐展示
- 姓氏详情页与繁简切换
- 分布热力图展示
- 家谱模板生成、OCR 占位识别与 PDF 导出
- 姓氏文化小游戏
