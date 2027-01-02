import type { DisplaySize } from './theme/displaySize';
import type { Appearance, ColorMode } from './theme/appearance';

export type RecordType = 'expense' | 'income' | 'transfer' | 'refund';
export type AccountType = 'cash' | 'bank' | 'wallet' | 'credit' | 'asset' | 'receivable' | 'payable';

export interface Category {
  id: string;
  name: string;
  icon?: string;
  color?: string;
  parent_id?: string | null;
}

export type BookIcon = 'book' | 'home' | 'wallet' | 'travel' | 'coffee' | 'heart' | 'shopping' | 'briefcase' | 'leaf' | 'star';

export interface BookAppearance {
  description?: string;
  icon?: BookIcon;
  cover_image?: string | null;
}

export type BookCreate = { name: string; currency?: string } & BookAppearance;
export type BookPatch = Partial<Pick<Book, 'name' | 'categories' | 'tags' | 'budget'>> & BookAppearance;

export interface Book extends BookAppearance {
  id: string;
  name: string;
  currency: string;
  categories: Category[];
  tags: string[];
  budget: string;
  appearance_local?: boolean;
}

interface GoldHolding {
  name: string;
  icon: string;
  grams: string;
}

export interface GoldInput extends GoldHolding {
  trade_price?: string;
  expected_grams?: string;
}

export interface GoldTrade {
  time: string;
  before_grams: string;
  after_grams: string;
  price: string | null;
  amount: string | null;
  stale: boolean;
  actual: boolean;
}

interface GoldPerformance {
  return_pct?: string | null;
  return_base?: string | null;
  trades?: GoldTrade[] | null;
  trades_complete?: boolean;
}

export interface GoldDay extends GoldPerformance {
  date: string;
  grams: string;
  price: string | null;
  balance: string | null;
  profit: string | null;
  stale: boolean;
}

export interface GoldAccount extends GoldHolding, GoldPerformance {
  id: string;
  book_id: string;
  balance: string | null;
  price: string | null;
  source_day: string | null;
  fetched_at: string | null;
  stale: boolean;
  today_profit: string | null;
  history: GoldDay[];
}

export interface Account {
  icon?: string;
  anchor_date?: string | null;
  anchor_balance?: string | null;
  id: string;
  book_id: string;
  name: string;
  type: AccountType;
  currency: string;
  opening_balance: string;
  credit_limit: string;
  balance: string;
  available_credit: string;
}

export interface RecordItem {
  title: string;
  amount: string;
  category_id?: string;
  tags?: string[];
}

export interface RecordInput {
  transaction_time?: string | null;
  fund_flow?: 'advance' | 'borrow' | 'borrow_spend' | 'repay' | null;
  advance_party?: string | null;
  id?: string;
  type: RecordType;
  title: string;
  amount: string;
  currency: string;
  date: string;
  account_id?: string | null;
  to_account_id?: string | null;
  to_amount?: string | null;
  category_id?: string | null;
  additional_category_ids?: string[];
  tags: string[];
  items?: RecordItem[];
  images: string[];
  merchant?: string;
  note?: string;
  refund_of?: string | null;
  source_id?: string | null;
}

export interface RepaymentInput {
  transaction_time?: string | null;
  id: string;
  account_id: string;
  amount: string;
  date: string;
  note?: string;
  images?: string[];
}

export interface AdvanceInput extends RepaymentInput {
  title: string;
  party: string;
  personal_amount?: string;
  category_id?: string | null;
  record_id?: string;
}

export interface AccountRecord extends RecordInput {
  created_at?: string;
  advance_original_items?: RecordItem[];
  advance_id?: string | null;
  id: string;
  book_id: string;
}

export interface ImageDay {
  time?: string;
  day: string;
  source: 'exif' | 'media' | 'capture' | 'filename' | 'modified';
}

export interface DateContext {
  local_day: string;
  image_days: (ImageDay | null)[];
}

export interface AccountSuggestion {
  name: string;
  type: 'cash' | 'bank' | 'wallet' | 'credit';
}

export interface ReceiptPosting extends RecordInput {
  merged_source_ids?: string[];
  ensure_accounts?: Partial<Record<'account_id' | 'to_account_id', AccountSuggestion>>;
}

export interface Candidate extends RecordInput {
  time_source?: Exclude<ImageDay['source'], 'modified'> | 'explicit' | 'status_bar' | 'unknown' | 'manual';
  fusion_conflicts?: string[];
  fusion_votes?: number;
  fusion_amounts?: [string, string][];
  fusion_dates?: string[];
  skippedAccountSides?: ('account_id' | 'to_account_id')[];
  account_suggestion?: AccountSuggestion;
  to_account_suggestion?: AccountSuggestion;
  id: string;
  source_id: string;
  date_source?: ImageDay['source'] | 'explicit' | 'relative' | 'local' | 'unknown' | 'manual';
  uncertain: string[];
  duplicate_id?: string | null;
  mergedSourceIds?: string[];
}

export interface RecognitionTask {
  model_runs?: { model: string; status: 'running' | 'done' | 'failed'; count?: number; error?: string }[];
  id: string;
  book_id: string;
  date_context?: DateContext | null;
  no_candidates?: boolean;
  status: 'queued' | 'processing' | 'done' | 'failed';
  images: string[];
  note: string;
  result: Candidate[];
  error: string | null;
  created_at: string;
}

export interface CategorySummary {
  id: string;
  name: string;
  amount: string;
  count: number;
  parent_id?: string | null;
}

export interface TagSummary {
  name: string;
  amount: string;
  count: number;
}

export interface TrendPoint {
  date: string;
  income: string;
  expense: string;
}

export interface Summary {
  income: string;
  expense: string;
  balance: string;
  budget: string;
  budget_remaining: string;
  currency: string;
  count: number;
  categories: CategorySummary[];
  tags: TagSummary[];
  trend: TrendPoint[];
  other_currencies: { currency: string; income: string; expense: string }[];
}

export interface AiSettings {
  ai_base_url: string;
  ai_api_key: string;
  ai_key_set: boolean;
  ai_model: string;
  ai_fusion_models?: string[];
  ai_provider: 'direct' | 'magpie';
  magpie_bundled?: boolean;
  magpie_web_available?: boolean;
  magpie_network_available?: boolean;
  magpie_url: string;
  magpie_admin_key?: string;
  magpie_admin_key_set?: boolean;
  magpie_workbuddy_agent?: string;
}

export interface RecordQuery {
  categoryReport?: { mode: 'primary' | 'inclusive'; currency: string; direct?: boolean };
  start?: string;
  end?: string;
  query?: string;
  type?: RecordType;
  account_id?: string;
  category_id?: string;
  tag?: string;
}

export interface ImportPreview {
  session_id: string;
  sheets: string[];
  sheet: string;
  rows: RecordInput[];
  warnings: string[];
  errors: { row: number; error: string }[];
}

export interface ImportResult {
  imported: number;
  skipped: number;
  warnings: string[];
}

export interface MagpieStatus {
  connected: boolean;
  version?: string;
  management: boolean;
  message: string;
  manager_url: string;
}

export interface MagpieProvider {
  id: string;
  name: string;
  type: 'preset' | 'subscription' | 'plugin' | 'custom' | string;
  status: 'ready' | 'off' | 'error' | 'not_ready' | string;
}

export interface WorkBuddyCapability {
  detected: boolean;
  agent_id?: string;
  plugin: boolean;
  package?: string;
}

export interface WorkBuddyAuth {
  supported: boolean;
  id?: string;
  agent_id?: string;
  url?: string;
  code?: string;
  state?: string;
  paste_callback?: boolean;
  paste_code?: boolean;
  instructions?: string;
  message: string;
}

export interface MagpieRoute {
  id: string;
  name: string;
  model: string;
  provider_id: string;
  members: string[];
  routing?: string;
  affinity?: string;
}

/** Picker details stay on the device. Only DateContext goes into the recognition request. */
export interface ReceiptMetadata {
  exifTime?: string;
  exifDay?: string;
  takenAt?: number;
  modifiedAt?: number;
  displayName?: string;
}

export interface SharedImage {
  name: string;
  mime: string;
  data: string;
  metadata?: ReceiptMetadata;
}

export interface AppPreferences {
  displaySize: DisplaySize;
  serverUrl: string;
  accessKey: string;
  theme: string;
  appearance: Appearance;
  colorMode: ColorMode;
  reduceTransparency: boolean;
  selectedBookId: string;
  demoMode: boolean;
}

export type MainPage = 'home' | 'report' | 'accounts' | 'settings';
export type PageName =
  | MainPage
  | 'account'
  | 'records'
  | 'record'
  | 'recognition'
  | 'statement'
  | 'reconcile'
  | 'batches'
  | 'batch'
  | 'books'
  | 'taxonomy'
  | 'budget'
  | 'reminder'
  | 'payments'
  | 'server'
  | 'ai'
  | 'magpie'
  | 'import'
  | 'export'
  | 'backup'
  | 'theme'
  | 'about';

export interface Route {
  name: PageName;
  id?: string;
  recordPreset?: Partial<RecordQuery>;
}
