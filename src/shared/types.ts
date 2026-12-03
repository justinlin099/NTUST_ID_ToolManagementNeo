export type Page =
  'home' | 'checkout' | 'returns' | 'members' | 'tools' | 'history' | 'dashboard' | 'settings';
export interface Member {
  id: string;
  studentNo: string;
  name: string;
  phone: string;
  department: string;
  enabled: number;
  cards: string[];
  outstanding: number;
}
export interface Tool {
  id: string;
  name: string;
  category: string;
  total: number;
  available: number;
  valuable: number;
  quick: number;
  enabled: number;
  note: string;
}
export interface LoanItem {
  id: string;
  loanId: string;
  toolId: string | null;
  toolName: string;
  quantity: number;
  returned: number;
  returns: ReturnEvent[];
}
export interface ReturnEvent {
  id: string;
  quantity: number;
  returnedAt: string;
  staffName: string;
}
export interface Loan {
  id: string;
  memberId: string;
  studentNo: string;
  memberName: string;
  phone: string;
  borrowedAt: string;
  dueAt: string | null;
  staffName: string;
  note: string;
  items: LoanItem[];
  outstanding: number;
  legacy: number;
}
export interface Staff {
  cards?: string[];
  id: string;
  name: string;
  role: 'admin' | 'assistant';
  enabled: number;
}
export interface Tile {
  id: string;
  title: string;
  subtitle: string;
  kind: 'internal' | 'url' | 'file' | 'notice';
  target: string;
  icon: string;
  color: string;
  enabled: boolean;
  order: number;
}
export interface ReaderState {
  simulated?: boolean;
  connected: boolean;
  ready: boolean;
  port: string;
  message: string;
  baudRate: number;
}
export interface ScanEvent {
  loginProof?: { challengeId: string; name?: string; token?: string; error?: string };
  reviewer?: { id: string; name: string; token?: string; reviewId?: string };
  bindingToken?: string;
  id: string;
  uid: string;
  at: string;
  member: Member | null;
}
export interface Snapshot {
  members: Member[];
  tools: Tool[];
  loans: Loan[];
  staff: Staff[];
  tiles: Tile[];
  settings: Record<string, string>;
  stats: { outstanding: number; borrowers: number; today: number; overdue: number };
  recent: Loan[];
  session: Staff | null;
  reader: ReaderState;
  dataPath: string;
  setupRequired: boolean;
  kiosk: boolean;
  demo: boolean;
}
export interface Bridge {
  call<T = unknown>(action: string, payload?: unknown): Promise<T>;
  onScan(handler: (event: ScanEvent) => void): () => void;
  onReader(handler: (state: ReaderState) => void): () => void;
}
declare global {
  interface Window {
    neo: Bridge;
  }
}
