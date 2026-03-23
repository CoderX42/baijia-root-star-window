export type SearchMode = 'exact' | 'fuzzy' | 'prefix' | 'semantic'

export interface FamousPerson {
  name: string
  dynasty?: string
  description?: string
}

export interface MigrationStep {
  era: string
  description: string
}

export interface DistributionPoint {
  region: string
  value: number
}

export interface SurnameRecord {
  id: number
  surname_simplified: string
  surname_traditional: string
  pinyin: string
  stroke_count: number | null
  radical: string | null
  is_compound: boolean
  origin_summary: string
  junwang: string[]
  tanghao: string[]
  famous_people: FamousPerson[]
  migration_history: MigrationStep[]
  modern_distribution: DistributionPoint[]
  baijiaxing_order: number
  population_rank: number | null
  variant_chars: string[]
  related_surnames: string[]
}

export interface PagedSurnames {
  items: SurnameRecord[]
  total: number
  page: number
  page_size: number
}

export interface FamilyMember {
  id: string
  parentId?: string
  name: string
  relation: string
  generation: number
}

export interface FamilyTreeTemplate {
  surname: string
  nodes: FamilyMember[]
}

export interface OcrResult {
  extractedText: string
  nodes: FamilyMember[]
}

export interface GameQuestion {
  id: string
  clue: string
  answer: string
  options: string[]
  explanation: string
}
