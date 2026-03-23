import axios from 'axios'
import {
  Alert,
  App as AntdApp,
  AutoComplete,
  Button,
  Card,
  Col,
  Descriptions,
  Drawer,
  Empty,
  Input,
  Layout,
  List,
  Menu,
  Radio,
  Row,
  Segmented,
  Select,
  Space,
  Spin,
  Statistic,
  Tag,
  Typography,
  Upload,
} from 'antd'
import ReactECharts from 'echarts-for-react'
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  type Edge,
  type Node,
} from 'reactflow'
import 'reactflow/dist/style.css'
import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import {
  Link,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router-dom'
import {
  fallbackFamilyTemplate,
  fallbackGameQuestions,
  fallbackOcrResult,
  fallbackSurnames,
} from './data/fallbackSurnames'
const CosmicCloud3D = lazy(
  () => import('./components/CosmicCloud3D').then((m) => ({ default: m.CosmicCloud3D })),
)
const SurnameCloudPage = lazy(
  () => import('./pages/StarMap/SurnameCloudPage'),
)
import type {
  FamilyMember,
  FamilyTreeTemplate,
  GameQuestion,
  OcrResult,
  PagedSurnames,
  SearchMode,
  SurnameRecord,
} from './types/surname'

type ScriptMode = 'simplified' | 'traditional'

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL ?? 'http://127.0.0.1:8000/api',
  timeout: 6000,
})

const ScriptModeContext = createContext<{
  scriptMode: ScriptMode
  setScriptMode: (mode: ScriptMode) => void
} | null>(null)

function useScriptMode() {
  const context = useContext(ScriptModeContext)
  if (!context) {
    throw new Error('ScriptModeContext is unavailable')
  }
  return context
}

function displaySurname(item: SurnameRecord, scriptMode: ScriptMode) {
  return scriptMode === 'traditional' ? item.surname_traditional || item.surname_simplified : item.surname_simplified
}

function localSearch(query: string, mode: SearchMode) {
  const keyword = query.trim().toLowerCase()
  if (!keyword) {
    return fallbackSurnames
  }

  return fallbackSurnames.filter((item) => {
    const text = `${item.surname_simplified}${item.surname_traditional}${item.pinyin}${item.origin_summary}`.toLowerCase()
    if (mode === 'exact') {
      return (
        item.surname_simplified === query ||
        item.surname_traditional === query ||
        item.pinyin.toLowerCase() === keyword
      )
    }
    if (mode === 'prefix') {
      return item.surname_simplified.startsWith(query) || item.pinyin.toLowerCase().startsWith(keyword)
    }
    if (mode === 'semantic') {
      return (
        item.related_surnames.some((value) => value.includes(query)) ||
        item.junwang.some((value) => value.includes(query)) ||
        item.tanghao.some((value) => value.includes(query)) ||
        item.origin_summary.includes(query)
      )
    }
    return text.includes(keyword)
  })
}

async function getSurnames(page = 1, pageSize = 24): Promise<PagedSurnames> {
  try {
    const response = await api.get<PagedSurnames>('/surnames', {
      params: { page, page_size: pageSize },
    })
    return response.data
  } catch {
    return {
      items: fallbackSurnames.slice((page - 1) * pageSize, page * pageSize),
      total: fallbackSurnames.length,
      page,
      page_size: pageSize,
    }
  }
}

async function getSurname(idOrName: string): Promise<SurnameRecord> {
  try {
    const response = await api.get<SurnameRecord>(`/surnames/${idOrName}`)
    return response.data
  } catch {
    const matched = fallbackSurnames.find(
      (item) => item.id.toString() === idOrName || item.surname_simplified === idOrName,
    )
    if (!matched) {
      throw new Error('未找到姓氏记录')
    }
    return matched
  }
}

async function getRandomSurname() {
  try {
    const response = await api.get<SurnameRecord>('/surnames/random')
    return response.data
  } catch {
    return fallbackSurnames[Math.floor(Math.random() * fallbackSurnames.length)]
  }
}

async function searchSurnames(query: string, mode: SearchMode) {
  try {
    const response = await api.get<{ items: SurnameRecord[] }>('/search', {
      params: { q: query, mode },
    })
    return response.data.items
  } catch {
    return localSearch(query, mode)
  }
}

async function getDistribution(idOrName: string) {
  try {
    const response = await api.get<SurnameRecord['modern_distribution']>(`/surnames/${idOrName}/distribution`)
    return response.data
  } catch {
    return (await getSurname(idOrName)).modern_distribution
  }
}

async function getFamilyTreeTemplate(surname: string): Promise<FamilyTreeTemplate> {
  try {
    const response = await api.get<FamilyTreeTemplate>('/family-tree/template', {
      params: { surname },
    })
    return response.data
  } catch {
    return {
      surname,
      nodes: fallbackFamilyTemplate.nodes.map((node) => ({
        ...node,
        name: node.name.replace('赵', surname),
      })),
    }
  }
}

async function saveFamilyTree(payload: { surname: string; members: FamilyMember[] }) {
  try {
    const response = await api.post<{ message: string }>('/family-tree', payload)
    return response.data
  } catch {
    return { message: `已在本地模拟保存 ${payload.members.length} 位成员。` }
  }
}

async function exportFamilyTree(payload: { surname: string; members: FamilyMember[] }) {
  try {
    const response = await api.post('/family-tree/export', payload, {
      responseType: 'blob',
    })
    return response.data as Blob
  } catch {
    return new Blob(
      [
        `${payload.surname}氏家谱\n\n${payload.members
          .map((member) => `第${member.generation}世 ${member.relation}：${member.name}`)
          .join('\n')}`,
      ],
      { type: 'text/plain;charset=utf-8' },
    )
  }
}

async function recognizeGenealogy(file: File): Promise<OcrResult> {
  try {
    const formData = new FormData()
    formData.append('file', file)
    const response = await api.post<OcrResult>('/family-tree/ocr', formData)
    return response.data
  } catch {
    return {
      ...fallbackOcrResult,
      extractedText: `${fallbackOcrResult.extractedText}\n来源文件：${file.name}`,
    }
  }
}

async function getGameQuestions(limit = 5): Promise<GameQuestion[]> {
  try {
    const response = await api.get<GameQuestion[]>('/game/questions', { params: { limit } })
    return response.data
  } catch {
    return fallbackGameQuestions.slice(0, limit)
  }
}

function SearchPanel({
  onResults,
}: {
  onResults?: (results: SurnameRecord[]) => void
}) {
  const navigate = useNavigate()
  const [mode, setMode] = useState<SearchMode>('fuzzy')
  const [query, setQuery] = useState('')
  const [options, setOptions] = useState<Array<{ value: string; label: ReactNode }>>([])

  useEffect(() => {
    if (!query.trim()) {
      setOptions([])
      return
    }

    const timer = window.setTimeout(async () => {
      const results = await searchSurnames(query, mode)
      onResults?.(results)
      setOptions(
        results.slice(0, 8).map((item) => ({
          value: item.surname_simplified,
          label: `${item.surname_simplified} · ${item.pinyin}`,
        })),
      )
    }, 250)

    return () => window.clearTimeout(timer)
  }, [mode, onResults, query])

  const handleSearch = async (value: string) => {
    const trimmed = value.trim()
    if (!trimmed) {
      return
    }
    const results = await searchSurnames(trimmed, mode)
    onResults?.(results)
    if (results[0]) {
      navigate(`/surnames/${results[0].id}`)
    }
  }

  return (
    <Space direction="vertical" className="w-full" size="middle">
      <Segmented
        block
        value={mode}
        options={[
          { label: '精确', value: 'exact' },
          { label: '模糊', value: 'fuzzy' },
          { label: '前缀', value: 'prefix' },
          { label: '语义', value: 'semantic' },
        ]}
        onChange={(value) => setMode(value as SearchMode)}
      />
      <AutoComplete className="w-full" options={options} onSearch={setQuery} onSelect={(value) => void handleSearch(value)}>
        <Input.Search
          allowClear
          size="large"
          placeholder="输入姓氏、拼音或文化线索，例如：赵 / zhao / 三槐堂"
          enterButton="检索"
          aria-label="姓氏检索"
          onSearch={(value) => void handleSearch(value)}
        />
      </AutoComplete>
    </Space>
  )
}

function SurnameSummaryCard({ item }: { item: SurnameRecord }) {
  const navigate = useNavigate()

  return (
    <button
      type="button"
      className="w-full rounded-2xl border border-white/10 bg-slate-900/70 p-4 text-left transition hover:border-amber-300/50"
      onClick={() => navigate(`/surnames/${item.id}`)}
    >
      <Typography.Title level={4} className="!mb-1 !text-white">
        {item.surname_simplified}
      </Typography.Title>
      <Typography.Text className="!text-slate-400">{item.pinyin}</Typography.Text>
      <Typography.Paragraph className="!mb-0 !mt-3 !text-slate-300">
        {item.origin_summary}
      </Typography.Paragraph>
    </button>
  )
}

function SurnameDetailCard({ surname }: { surname: SurnameRecord }) {
  const { scriptMode } = useScriptMode()

  return (
    <Card
      title={
        <Space align="baseline">
          <Typography.Title level={3} className="!mb-0">
            {displaySurname(surname, scriptMode)}
          </Typography.Title>
          <Typography.Text type="secondary">{surname.pinyin}</Typography.Text>
          {surname.is_compound ? <Tag color="purple">复姓</Tag> : <Tag color="blue">单姓</Tag>}
        </Space>
      }
    >
      <Descriptions bordered column={1} size="small">
        <Descriptions.Item label="起源概述">{surname.origin_summary}</Descriptions.Item>
        <Descriptions.Item label="郡望">
          <Space wrap>{surname.junwang.map((value) => <Tag key={value}>{value}</Tag>)}</Space>
        </Descriptions.Item>
        <Descriptions.Item label="堂号">
          <Space wrap>{surname.tanghao.map((value) => <Tag color="gold" key={value}>{value}</Tag>)}</Space>
        </Descriptions.Item>
        <Descriptions.Item label="部首 / 笔画">
          {surname.radical ?? '待补充'} / {surname.stroke_count ?? '待补充'}
        </Descriptions.Item>
        <Descriptions.Item label="异体字">
          {surname.variant_chars.length ? surname.variant_chars.join('、') : '暂无'}
        </Descriptions.Item>
      </Descriptions>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card size="small" title="代表人物">
          <List
            dataSource={surname.famous_people}
            locale={{ emptyText: '正在补充代表人物资料' }}
            renderItem={(person) => (
              <List.Item>
                <List.Item.Meta
                  title={`${person.name}${person.dynasty ? ` · ${person.dynasty}` : ''}`}
                  description={person.description ?? '暂无简介'}
                />
              </List.Item>
            )}
          />
        </Card>
        <Card size="small" title="迁徙脉络">
          <List
            dataSource={surname.migration_history}
            locale={{ emptyText: '正在补充迁徙资料' }}
            renderItem={(step) => (
              <List.Item>
                <List.Item.Meta title={step.era} description={step.description} />
              </List.Item>
            )}
          />
        </Card>
      </div>
    </Card>
  )
}


function HomePage() {
  const navigate = useNavigate()
  const { scriptMode } = useScriptMode()
  const [items, setItems] = useState<SurnameRecord[]>([])
  const [randomPick, setRandomPick] = useState<SurnameRecord | null>(null)
  const [selected, setSelected] = useState<SurnameRecord | null>(null)
  const [results, setResults] = useState<SurnameRecord[]>([])

  useEffect(() => {
    void (async () => {
      const [list, random] = await Promise.all([getSurnames(1, 24), getRandomSurname()])
      setItems(list.items)
      setRandomPick(random)
    })()
  }, [])

  return (
    <div className="space-y-6">
      <Card className="overflow-hidden bg-[radial-gradient(circle_at_top,_rgba(245,158,11,0.18),_rgba(15,23,42,1)_55%)]">
        <Space direction="vertical" size="large" className="w-full">
          <div>
            <Typography.Title level={1} className="!mb-3 !text-white">
              姓氏文化数字化入口
            </Typography.Title>
            <Typography.Paragraph className="max-w-3xl !text-slate-300">
              围绕中华姓氏文化构建展示、检索、互动与产业延展能力，支持姓氏云图、详情卡片、分布热力、家谱模板与溯源小游戏。
            </Typography.Paragraph>
          </div>
          <SearchPanel onResults={setResults} />
          {/* 星云图入口 */}
          <button
            type="button"
            className="w-full rounded-2xl border border-amber-300/25 text-left transition-all hover:border-amber-300/55 hover:bg-amber-400/8"
            style={{
              background: 'radial-gradient(ellipse at 30% 50%, rgba(251,191,36,0.12), rgba(8,8,12,0.95) 60%)',
              padding: '20px 24px',
            }}
            onClick={() => navigate('/cloud')}
          >
            <div className="flex items-center justify-between">
              <div>
                <div className="text-amber-200 font-bold text-lg tracking-wider">✦ 百家姓星云图</div>
                <div className="text-slate-400 text-sm mt-1">沉浸式全屏姓氏关联关系可视化 · 点击进入</div>
              </div>
              <span className="text-amber-400 text-2xl">→</span>
            </div>
          </button>
          <Row gutter={[16, 16]}>
            <Col xs={12} lg={6}>
              <Statistic title="首批整理姓氏" value={489} />
            </Col>
            <Col xs={12} lg={6}>
              <Statistic title="复姓支持" value={78} />
            </Col>
            <Col xs={12} lg={6}>
              <Statistic title="互动模块" value={4} />
            </Col>
            <Col xs={12} lg={6}>
              <Statistic title="接口能力" value={6} suffix="+" />
            </Col>
          </Row>
        </Space>
      </Card>

      <Row gutter={[16, 16]}>
        <Col xs={24} xl={16}>
          <Card title="姓氏星云" styles={{ body: { padding: 0 } }}>
            <Suspense
              fallback={
                <div className="flex h-[500px] items-center justify-center rounded-2xl bg-slate-950">
                  <Typography.Text className="!text-slate-400">星云加载中…</Typography.Text>
                </div>
              }
            >
              <CosmicCloud3D items={items} scriptMode={scriptMode} onSelect={setSelected} />
            </Suspense>
            <div className="px-6 py-4">
              <Typography.Paragraph className="!mb-0 !text-slate-400">
                三维宇宙关系网 — 点击星体查看姓氏详情，拖拽旋转，滚轮缩放
              </Typography.Paragraph>
            </div>
          </Card>
        </Col>
        <Col xs={24} xl={8}>
          <Card
            title="今日推荐姓氏"
            extra={
              randomPick ? (
                <button
                  type="button"
                  className="cursor-pointer border-0 bg-transparent p-0 text-amber-400"
                  onClick={() => navigate(`/surnames/${randomPick.id}`)}
                >
                  查看详情
                </button>
              ) : null
            }
          >
            {randomPick ? (
              <SurnameDetailCard surname={randomPick} />
            ) : (
              <Typography.Text>加载中...</Typography.Text>
            )}
          </Card>
        </Col>
      </Row>

      <Card title="检索结果预览">
        {results.length ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {results.slice(0, 6).map((item) => (
              <SurnameSummaryCard key={item.id} item={item} />
            ))}
          </div>
        ) : (
          <Typography.Text className="!text-slate-400">
            输入姓氏、拼音或堂号，即可查看实时检索结果。
          </Typography.Text>
        )}
      </Card>

      <Drawer
        title={selected ? `${selected.surname_simplified}姓详情速览` : '姓氏速览'}
        width={560}
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
      >
        {selected ? <SurnameDetailCard surname={selected} /> : null}
      </Drawer>
    </div>
  )
}

function SurnameDetailPage() {
  const navigate = useNavigate()
  const { surnameId = '' } = useParams()
  const [surname, setSurname] = useState<SurnameRecord | null>(null)
  const [related, setRelated] = useState<SurnameRecord[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void (async () => {
      try {
        const record = await getSurname(surnameId)
        setSurname(record)
        const relatedRecords = record.related_surnames.length
          ? await Promise.all(record.related_surnames.map((name) => getSurname(name).catch(() => null)))
          : await searchSurnames(record.surname_simplified, 'semantic')
        setRelated(relatedRecords.filter(Boolean).slice(0, 4) as SurnameRecord[])
        setError(null)
      } catch (caughtError) {
        setError(caughtError instanceof Error ? caughtError.message : '加载失败')
      }
    })()
  }, [surnameId])

  if (error) {
    return <Alert type="error" message="姓氏详情加载失败" description={error} />
  }

  if (!surname) {
    return <Spin size="large" />
  }

  return (
    <div className="space-y-6">
      <SurnameDetailCard surname={surname} />
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={12}>
          <Card title="文化标签">
            <div className="flex flex-wrap gap-2">
              <Tag color="blue">《百家姓》排序：{surname.baijiaxing_order}</Tag>
              {surname.population_rank ? <Tag color="gold">人口参考位次：{surname.population_rank}</Tag> : null}
              {surname.is_compound ? <Tag color="purple">复姓保护展示</Tag> : <Tag color="cyan">单姓数据库</Tag>}
            </div>
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card title="同源 / 关联姓氏">
            {related.length ? (
              <div className="flex flex-wrap gap-3">
                {related.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="rounded-full border border-white/10 px-4 py-2 text-white hover:border-amber-300/50"
                    onClick={() => navigate(`/surnames/${item.id}`)}
                  >
                    {item.surname_simplified}
                  </button>
                ))}
              </div>
            ) : (
              <Typography.Text className="!text-slate-400">暂无更多关联姓氏。</Typography.Text>
            )}
          </Card>
        </Col>
      </Row>
    </div>
  )
}

function DistributionPage() {
  const [items, setItems] = useState<SurnameRecord[]>([])
  const [selectedId, setSelectedId] = useState<string>('1')
  const [distribution, setDistribution] = useState<SurnameRecord['modern_distribution']>([])

  useEffect(() => {
    void (async () => {
      const response = await getSurnames(1, 30)
      setItems(response.items)
    })()
  }, [])

  useEffect(() => {
    void (async () => {
      if (!selectedId) {
        return
      }
      const data = await getDistribution(selectedId)
      setDistribution(data)
    })()
  }, [selectedId])

  const current = items.find((item) => item.id.toString() === selectedId)

  const option = useMemo(
    () => ({
      backgroundColor: 'transparent',
      tooltip: { trigger: 'axis' },
      grid: { left: 40, right: 20, top: 30, bottom: 40 },
      xAxis: {
        type: 'category',
        data: distribution.map((item) => item.region),
        axisLabel: { color: '#94a3b8' },
        axisLine: { lineStyle: { color: '#334155' } },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: '#94a3b8' },
        splitLine: { lineStyle: { color: 'rgba(148, 163, 184, 0.12)' } },
      },
      visualMap: {
        min: 0,
        max: Math.max(1, ...distribution.map((item) => item.value)),
        show: false,
        inRange: { color: ['#fde68a', '#f59e0b', '#b45309'] },
      },
      series: [
        {
          type: 'bar',
          data: distribution.map((item) => item.value),
          itemStyle: { borderRadius: [8, 8, 0, 0] },
        },
      ],
    }),
    [distribution],
  )

  return (
    <div className="space-y-6">
      <Card>
        <Space direction="vertical" size="middle" className="w-full">
          <Typography.Title level={2} className="!mb-0 !text-white">
            姓氏分布热力
          </Typography.Title>
          <Typography.Paragraph className="!mb-0 !text-slate-300">
            首期以省域热度条形热图呈现现代分布，并预留迁徙时序与地理 API 扩展能力。
          </Typography.Paragraph>
          <Select
            showSearch
            value={selectedId}
            options={items.map((item) => ({
              label: `${item.surname_simplified} · ${item.pinyin}`,
              value: item.id.toString(),
            }))}
            onChange={setSelectedId}
          />
        </Space>
      </Card>
      <Card title={`${current?.surname_simplified ?? '姓氏'}现代分布热度`}>
        {distribution.length ? (
          <ReactECharts option={option} style={{ height: 360 }} />
        ) : (
          <Empty description="暂无分布数据" />
        )}
      </Card>
    </div>
  )
}

function FamilyTreePage() {
  const { message } = AntdApp.useApp()
  const [surname, setSurname] = useState('赵')
  const [members, setMembers] = useState<FamilyMember[]>([])
  const [memberName, setMemberName] = useState('')
  const [relation, setRelation] = useState('支系成员')

  useEffect(() => {
    void (async () => {
      const template = await getFamilyTreeTemplate(surname)
      setMembers(template.nodes)
    })()
  }, [surname])

  const nodes = useMemo<Node[]>(
    () =>
      members.map((member, index) => ({
        id: member.id,
        draggable: false,
        position: { x: (index % 3) * 220, y: (member.generation - 1) * 130 },
        data: { label: `${member.name}\n${member.relation}` },
      })),
    [members],
  )

  const edges = useMemo<Edge[]>(
    () =>
      members
        .filter((member) => member.parentId)
        .map((member) => ({
          id: `${member.parentId}-${member.id}`,
          source: member.parentId as string,
          target: member.id,
          animated: member.generation <= 2,
        })),
    [members],
  )

  const addMember = () => {
    if (!memberName.trim()) {
      message.warning('请先输入成员姓名')
      return
    }
    const parent = members[members.length - 1]
    setMembers((current) => [
      ...current,
      {
        id: `member-${Date.now()}`,
        parentId: parent?.id,
        name: memberName.trim(),
        relation,
        generation: parent ? parent.generation + 1 : 1,
      },
    ])
    setMemberName('')
    setRelation('支系成员')
  }

  const save = async () => {
    const result = await saveFamilyTree({ surname, members })
    message.success(result.message)
  }

  const download = async () => {
    const blob = await exportFamilyTree({ surname, members })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${surname}氏家谱.${blob.type.includes('pdf') ? 'pdf' : 'txt'}`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-6">
      <Card>
        <Typography.Title level={2} className="!mb-2 !text-white">
          家谱模板生成器
        </Typography.Title>
        <Typography.Paragraph className="!mb-0 !text-slate-300">
          支持基础谱系模板、OCR 辅助录入与导出能力，可作为宗亲联结、文旅服务与线下修谱活动的数字化入口。
        </Typography.Paragraph>
      </Card>
      <div className="grid gap-6 xl:grid-cols-[320px,1fr]">
        <Card title="模板设置">
          <Space direction="vertical" className="w-full" size="middle">
            <Select
              value={surname}
              options={[
                { label: '赵', value: '赵' },
                { label: '李', value: '李' },
                { label: '王', value: '王' },
                { label: '欧阳', value: '欧阳' },
              ]}
              onChange={setSurname}
            />
            <Input placeholder="新增成员姓名" value={memberName} onChange={(event) => setMemberName(event.target.value)} />
            <Select
              value={relation}
              options={['始迁祖', '高祖', '曾祖', '祖父', '父辈', '本人', '子辈', '支系成员'].map((value) => ({
                label: value,
                value,
              }))}
              onChange={setRelation}
            />
            <Space wrap>
              <Button type="primary" onClick={addMember}>
                新增成员
              </Button>
              <Button onClick={() => void save()}>保存模板</Button>
              <Button onClick={() => void download()}>导出</Button>
            </Space>
            <Upload
              showUploadList={false}
              beforeUpload={(file) => {
                void (async () => {
                  const result = await recognizeGenealogy(file)
                  setMembers(result.nodes)
                  message.success('已完成 OCR 初步识别并生成家谱节点')
                })()
                return false
              }}
            >
              <Button>上传谱牒图片并 OCR 识别</Button>
            </Upload>
          </Space>
        </Card>
        <Card title={`${surname}氏家谱图谱`}>
          <div className="h-[560px] rounded-2xl border border-slate-200/10 bg-slate-900/60">
            <ReactFlow nodes={nodes} edges={edges} fitView>
              <MiniMap />
              <Controls />
              <Background />
            </ReactFlow>
          </div>
        </Card>
      </div>
    </div>
  )
}

function GamePage() {
  const [questions, setQuestions] = useState<GameQuestion[]>([])
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [submitted, setSubmitted] = useState(false)

  useEffect(() => {
    void (async () => {
      const result = await getGameQuestions(5)
      setQuestions(result)
    })()
  }, [])

  const score = useMemo(
    () => questions.filter((question) => answers[question.id] === question.answer).length,
    [answers, questions],
  )

  return (
    <div className="space-y-6">
      <Card>
        <Typography.Title level={2} className="!mb-2 !text-white">
          姓氏溯源小游戏
        </Typography.Title>
        <Typography.Paragraph className="!mb-0 !text-slate-300">
          通过堂号、人物、郡望与迁徙线索进行互动答题，帮助用户在轻量场景中加深姓氏文化记忆。
        </Typography.Paragraph>
      </Card>
      {questions.map((question, index) => (
        <Card key={question.id} title={`第 ${index + 1} 题`}>
          <Space direction="vertical" size="middle" className="w-full">
            <Typography.Text strong>{question.clue}</Typography.Text>
            <Radio.Group
              value={answers[question.id]}
              onChange={(event) =>
                setAnswers((current) => ({
                  ...current,
                  [question.id]: event.target.value,
                }))
              }
            >
              <Space direction="vertical">
                {question.options.map((option) => (
                  <Radio key={option} value={option}>
                    {option}
                  </Radio>
                ))}
              </Space>
            </Radio.Group>
            {submitted ? (
              <>
                <Tag color={answers[question.id] === question.answer ? 'success' : 'error'}>
                  {answers[question.id] === question.answer ? '回答正确' : `正确答案：${question.answer}`}
                </Tag>
                <Typography.Paragraph className="!mb-0">{question.explanation}</Typography.Paragraph>
              </>
            ) : null}
          </Space>
        </Card>
      ))}
      <Card>
        <Space wrap>
          <Button type="primary" onClick={() => setSubmitted(true)}>
            提交答案
          </Button>
          <Button
            onClick={() => {
              setAnswers({})
              setSubmitted(false)
            }}
          >
            重新挑战
          </Button>
          {submitted ? <Tag color="gold">当前得分：{score} / {questions.length}</Tag> : null}
        </Space>
      </Card>
    </div>
  )
}

function AppLayout({ children }: { children: ReactNode }) {
  const location = useLocation()
  const { scriptMode, setScriptMode } = useScriptMode()
  const menuItems = [
    { key: '/', label: <Link to="/">首页</Link> },
    { key: '/cloud', label: <Link to="/cloud">✦ 星云图</Link> },
    { key: '/distribution', label: <Link to="/distribution">分布热力</Link> },
    { key: '/family-tree', label: <Link to="/family-tree">家谱模板</Link> },
    { key: '/game', label: <Link to="/game">溯源游戏</Link> },
  ]
  const activeKey =
    menuItems.find((item) => (item.key === '/' ? location.pathname === '/' : location.pathname.startsWith(item.key)))
      ?.key ?? '/'

  return (
    <Layout className="min-h-screen bg-slate-950 text-slate-100">
      <Layout.Header className="sticky top-0 z-20 flex h-auto flex-wrap items-center justify-between gap-4 border-b border-white/10 bg-slate-950/90 px-4 py-4 backdrop-blur md:px-8">
        <Space direction="vertical" size={0}>
          <Typography.Title level={3} className="!mb-0 !text-white">
            百家姓星云
          </Typography.Title>
          <Typography.Text className="!text-slate-400">
            姓氏文化数字化展示、检索与互动平台
          </Typography.Text>
        </Space>
        <Segmented
          value={scriptMode}
          options={[
            { label: '简体', value: 'simplified' },
            { label: '繁体', value: 'traditional' },
          ]}
          onChange={(value) => setScriptMode(value as ScriptMode)}
        />
      </Layout.Header>
      <Layout>
        <Layout.Sider breakpoint="lg" collapsedWidth="0" width={220} className="border-r border-white/10 bg-slate-950">
          <Menu theme="dark" mode="inline" selectedKeys={[activeKey]} items={menuItems} className="h-full border-0 bg-slate-950 pt-4" />
        </Layout.Sider>
        <Layout.Content className="bg-slate-950 px-4 py-6 md:px-8">{children}</Layout.Content>
      </Layout>
    </Layout>
  )
}

function AppRoutes() {
  return (
    <Routes>
      <Route
        path="/"
        element={
          <AppLayout>
            <HomePage />
          </AppLayout>
        }
      />
      <Route
        path="/surnames/:surnameId"
        element={
          <AppLayout>
            <SurnameDetailPage />
          </AppLayout>
        }
      />
      <Route
        path="/distribution"
        element={
          <AppLayout>
            <DistributionPage />
          </AppLayout>
        }
      />
      <Route
        path="/family-tree"
        element={
          <AppLayout>
            <FamilyTreePage />
          </AppLayout>
        }
      />
      <Route
        path="/game"
        element={
          <AppLayout>
            <GamePage />
          </AppLayout>
        }
      />
      <Route
        path="/cloud"
        element={
          <Suspense fallback={
            <div className="flex h-screen w-screen items-center justify-center bg-[#08080C]">
              <span className="text-slate-500 text-sm">星云加载中…</span>
            </div>
          }>
            <SurnameCloudPage />
          </Suspense>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

export default function App() {
  const [scriptMode, setScriptMode] = useState<ScriptMode>('simplified')

  return (
    <ScriptModeContext.Provider value={{ scriptMode, setScriptMode }}>
      <AppRoutes />
    </ScriptModeContext.Provider>
  )
}
