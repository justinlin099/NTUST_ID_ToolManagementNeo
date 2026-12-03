import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Activity,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Clock3,
  Download,
  ExternalLink,
  FileText,
  Grip,
  History,
  LayoutDashboard,
  LogOut,
  Monitor,
  MoreHorizontal,
  Pencil,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Trash2,
  Users,
  Wrench,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { Loan, Member, Page, ScanEvent, Snapshot, Staff, Tile, Tool } from '../shared/types';
import './styles.css';
import { StudentApp } from './student';

interface CartLine extends Tool {
  quantity: number;
  manual?: boolean;
}

const navigation: { page: Page; label: string; icon: LucideIcon }[] = [
  { page: 'home', label: '工作台', icon: LayoutDashboard },
  { page: 'checkout', label: '借用工具', icon: ArrowUpRight },
  { page: 'returns', label: '歸還工具', icon: ArrowDownLeft },
  { page: 'members', label: '學生與卡片', icon: Users },
  { page: 'tools', label: '工具管理', icon: Wrench },
  { page: 'history', label: '借還紀錄', icon: History },
  { page: 'dashboard', label: '使用概況', icon: Activity },
  { page: 'settings', label: '系統設定', icon: Settings },
];
const formatDate = (value: string | null) =>
  value
    ? new Date(value).toLocaleString('zh-TW', {
        timeZone: 'Asia/Taipei',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : '—';
const includes = (query: string, ...values: unknown[]) =>
  values.join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
const call = <T,>(action: string, payload?: unknown) => window.neo.call<T>(action, payload);
function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
function Empty({ title, detail }: { title: string; detail?: string }) {
  return (
    <div className="empty">
      <Wrench size={30} />
      <strong>{title}</strong>
      {detail && <p>{detail}</p>}
    </div>
  );
}
function Badge({ children, tone = 'mint' }: { children: ReactNode; tone?: string }) {
  return <span className={`badge ${tone}`}>{children}</span>;
}
function SearchBox({
  value,
  onChange,
  placeholder = '搜尋…',
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="search">
      <Search size={17} />
      <input
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {value && (
        <button className="icon-button" aria-label="清除搜尋" onClick={() => onChange('')}>
          <X size={14} />
        </button>
      )}
    </div>
  );
}
function Modal({
  title,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? 'modal wide' : 'modal'}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="modal-heading">
        <h2>{title}</h2>
        <button className="icon-button" aria-label="關閉視窗" onClick={onClose}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}
function Stat({
  label,
  value,
  icon: Icon,
  detail,
  tone = 'mint',
}: {
  label: string;
  value: number;
  icon: LucideIcon;
  detail: string;
  tone?: string;
}) {
  return (
    <div className="stat">
      <span className={`stat-icon ${tone}`}>
        <Icon size={20} />
      </span>
      <span className="stat-label">{label}</span>
      <strong>{value.toLocaleString()}</strong>
      <small>{detail}</small>
    </div>
  );
}
function Pagination({
  page,
  total,
  onChange,
}: {
  page: number;
  total: number;
  onChange: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / 20));
  return (
    <div className="pagination">
      <span>共 {total.toLocaleString()} 筆</span>
      <div>
        <button aria-label="上一頁" disabled={page <= 1} onClick={() => onChange(page - 1)}>
          <ChevronLeft size={16} />
        </button>
        <span>
          {page} / {pages}
        </span>
        <button aria-label="下一頁" disabled={page >= pages} onClick={() => onChange(page + 1)}>
          <ChevronRight size={16} />
        </button>
      </div>
    </div>
  );
}

function Auth({
  snapshot,
  onLogin,
  notify,
}: {
  snapshot: Snapshot;
  onLogin: (snapshot: Snapshot) => void;
  notify: (message: string, error?: boolean) => void;
}) {
  const [name, setName] = useState(snapshot.staff.find((s) => s.enabled)?.name ?? '');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [pending, setPending] = useState(false);
  const [mode, setMode] = useState<'card' | 'account'>(snapshot.setupRequired ? 'account' : 'card');
  const [cardReady, setCardReady] = useState(false);
  const [cardMessage, setCardMessage] = useState('請刷助教學生證');
  const [cardAttempt, setCardAttempt] = useState(0);
  useEffect(() => {
    if (snapshot.setupRequired || mode !== 'card') return;
    let challengeId = '',
      disposed = false,
      completed = false,
      verifying = false;
    let timer: ReturnType<typeof setTimeout>;
    setCardReady(false);
    setCardMessage('請刷助教學生證');
    const off = window.neo.onScan(async (event) => {
      const proof = event.loginProof;
      if (
        !proof ||
        proof.challengeId !== challengeId ||
        disposed ||
        verifying ||
        Date.now() - Date.parse(event.at) > 5000
      )
        return;
      if (proof.error) {
        setCardMessage(proof.error);
        return;
      }
      if (!proof.token) return;
      verifying = true;
      setPending(true);
      try {
        const next = await call<Snapshot>('login.card.complete', {
          challengeId,
          token: proof.token,
        });
        if (!disposed) {
          completed = true;
          onLogin(next);
        } else await call('login.card.cancel', { challengeId });
      } catch (error) {
        if (!disposed) {
          setCardReady(false);
          notify(error instanceof Error ? error.message : '刷卡登入失敗', true);
        }
      } finally {
        if (!disposed) setPending(false);
      }
    });
    void call<string>('login.card.begin')
      .then((value) => {
        challengeId = value;
        if (disposed) {
          void call('login.card.cancel', { challengeId }).catch(() => {});
          return;
        }
        setCardReady(true);
        timer = setTimeout(() => {
          setCardReady(false);
          setCardMessage('刷卡等待已逾時，請重試');
          void call('login.card.cancel', { challengeId }).catch(() => {});
        }, 60000);
      })
      .catch((error) => {
        if (!disposed) setCardMessage(error instanceof Error ? error.message : '無法等待刷卡');
      });
    return () => {
      disposed = true;
      clearTimeout(timer);
      off();
      if (challengeId && !completed)
        void call('login.card.cancel', { challengeId }).catch(() => {});
    };
  }, [mode, cardAttempt, snapshot.setupRequired]);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!snapshot.setupRequired && mode === 'card') return;
    if (pending) return;
    if (snapshot.setupRequired && password !== repeat) {
      notify('兩次密碼不一致', true);
      return;
    }
    setPending(true);
    try {
      onLogin(await call<Snapshot>(snapshot.setupRequired ? 'setup' : 'login', { name, password }));
    } catch (error) {
      notify(error instanceof Error ? error.message : '登入失敗', true);
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="auth-screen">
      <div className="auth-art">
        <div className="brand-symbol">
          <Wrench size={32} />
        </div>
        <h1>{snapshot.settings.title}</h1>
        <p>工具管理</p>
      </div>
      <form className="auth-form" onSubmit={submit}>
        <Badge>
          <ShieldCheck size={13} /> 本機離線系統
        </Badge>
        <h2>{snapshot.setupRequired ? '初始設定' : '管理登入'}</h2>
        <p>
          {snapshot.setupRequired
            ? '首次使用，請建立管理員帳號。資料只儲存在這台電腦。'
            : '登入後可維護學生、工具與系統設定。'}
        </p>
        {!snapshot.setupRequired && (
          <div className="auth-method" role="group" aria-label="登入方式">
            <button
              type="button"
              disabled={pending}
              aria-pressed={mode === 'card'}
              onClick={() => setMode('card')}
            >
              刷助教卡
            </button>
            <button
              type="button"
              disabled={pending}
              aria-pressed={mode === 'account'}
              onClick={() => setMode('account')}
            >
              帳號密碼
            </button>
          </div>
        )}
        {mode === 'card' && !snapshot.setupRequired ? (
          <section className="auth-card-prompt" aria-label="助教學生證登入" data-ready={cardReady}>
            <Radio size={42} />
            <strong>{pending ? '正在登入…' : cardMessage}</strong>
            <span>{snapshot.reader.message}</span>
            {!cardReady && !pending && (
              <button type="button" onClick={() => setCardAttempt((value) => value + 1)}>
                重新等待刷卡
              </button>
            )}
          </section>
        ) : (
          <>
            <Field label={snapshot.setupRequired ? '管理員名稱' : '帳號'}>
              {snapshot.setupRequired ? (
                <input
                  autoFocus
                  required
                  maxLength={50}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              ) : (
                <select aria-label="帳號" value={name} onChange={(e) => setName(e.target.value)}>
                  <option value="">選擇助教帳號</option>
                  {snapshot.staff
                    .filter((s) => s.enabled)
                    .map((s) => (
                      <option key={s.id}>{s.name}</option>
                    ))}
                </select>
              )}
            </Field>
            <Field label="密碼">
              <input
                type="password"
                autoComplete={snapshot.setupRequired ? 'new-password' : 'current-password'}
                required
                minLength={snapshot.setupRequired ? 8 : 1}
                maxLength={128}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            {snapshot.setupRequired && (
              <Field label="再次輸入密碼">
                <input
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={repeat}
                  onChange={(e) => setRepeat(e.target.value)}
                />
              </Field>
            )}
            <button className="primary large" disabled={pending || !name}>
              {pending ? '處理中…' : snapshot.setupRequired ? '建立工作台' : '登入工作台'}
              <ArrowRight size={18} />
            </button>
          </>
        )}
        <p className="auth-note">
          <Monitor size={15} /> 所有借還紀錄與設定保存在本機
        </p>
      </form>
    </div>
  );
}

function App() {
  const [showLogin, setShowLogin] = useState(false),
    [scanToken, setScanToken] = useState(''),
    [registration, setRegistration] = useState<'new' | 'link' | null>(null),
    [studentNumber, setStudentNumber] = useState(''),
    [reviewerId, setReviewerId] = useState('');
  const [manualCart, setManualCart] = useState<CartLine[]>([]);
  const loginTarget = useRef<Page>('home');
  const [manualEdit, setManualEdit] = useState(false);
  const [data, setData] = useState<Snapshot | null>(null),
    [page, setPage] = useState<Page>('home'),
    [query, setQuery] = useState(''),
    [busy, setBusy] = useState(false),
    [toast, setToast] = useState<{ message: string; error: boolean } | null>(null),
    [fatal, setFatal] = useState('');
  const [selectedId, setSelectedId] = useState(''),
    [cart, setCart] = useState<Record<string, number>>({}),
    [dueAt, setDueAt] = useState(''),
    [note, setNote] = useState(''),
    [unknownUid, setUnknownUid] = useState('');
  const [memberEdit, setMemberEdit] = useState<Partial<Member> | null>(null),
    [toolEdit, setToolEdit] = useState<Partial<Tool> | null>(null),
    [bindMember, setBindMember] = useState<Member | null>(null),
    [bindStaff, setBindStaff] = useState<Staff | null>(null),
    [bindUid, setBindUid] = useState(''),
    [returnLoan, setReturnLoan] = useState<Loan | null>(null),
    [confirmCheckout, setConfirmCheckout] = useState(false),
    [notice, setNotice] = useState<Tile | null>(null),
    [historyPage, setHistoryPage] = useState(1),
    [onlyOpen, setOnlyOpen] = useState(false),
    [category, setCategory] = useState('全部工具');
  const busyRef = useRef(false),
    requestRef = useRef('');
  function notify(message: string, error = false) {
    setToast({ message, error });
  }
  async function refresh() {
    const next = await call<Snapshot>('snapshot');
    setData(next);
    return next;
  }
  async function execute<T>(fn: () => Promise<T>, message = ''): Promise<{ value: T } | undefined> {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const value = await fn();
      await refresh();
      if (message) notify(message);
      return { value };
    } catch (error) {
      notify(error instanceof Error ? error.message : '操作失敗，請重試', true);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!window.neo) {
      setFatal('請使用 Tool Management Neo 桌面程式開啟此畫面。');
      return;
    }
    void refresh().catch((e) => setFatal(String(e)));
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    setQuery('');
    setHistoryPage(1);
    if (!data?.kiosk) setUnknownUid('');
  }, [page]);
  useEffect(() => {
    document.documentElement.style.fontSize = `${(15 * Number(data?.settings.textScale ?? 100)) / 100}px`;
  }, [data?.settings.textScale]);
  useEffect(() => {
    setPage(data?.session ? loginTarget.current : 'home');
    loginTarget.current = 'home';
    setSelectedId('');
    setCart({});
    setManualCart([]);
    setManualEdit(false);
    setConfirmCheckout(false);
    setMemberEdit(null);
    setToolEdit(null);
    setBindMember(null);
    setBindStaff(null);
    setBindUid('');
    setReturnLoan(null);
    setUnknownUid('');
    setNote('');
    setDueAt('');
    setShowLogin(false);
    setRegistration(null);
    setStudentNumber('');
    setReviewerId('');
  }, [data?.session?.id]);
  useEffect(() => {
    if (!data?.kiosk || (!selectedId && !registration)) return;
    let timer: ReturnType<typeof setTimeout>;
    const restart = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void execute(() => call('kiosk.reset'));
        setSelectedId('');
        setStudentNumber('');
        setCart({});
        setManualCart([]);
        setReturnLoan(null);
        setConfirmCheckout(false);
        setReviewerId('');
        setRegistration(null);
        setUnknownUid('');
        setScanToken('');
        setManualEdit(false);
        setPage('home');
      }, 120000);
    };
    restart();
    window.addEventListener('pointerdown', restart);
    window.addEventListener('keydown', restart);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', restart);
      window.removeEventListener('keydown', restart);
    };
  }, [data?.kiosk, selectedId, registration]);
  useEffect(() => {
    if (!window.neo) return;
    return window.neo.onReader((reader) => setData((old) => (old ? { ...old, reader } : old)));
  }, []);
  useEffect(() => {
    if (!window.neo) return;
    return window.neo.onScan((event: ScanEvent) => {
      if (data?.kiosk) return;
      if (Date.now() - Date.parse(event.at) > 5000 || (!data?.session && !data?.kiosk) || showLogin)
        return;
      if (bindStaff) {
        setBindUid(event.uid);
        notify('已讀取卡片，請核對助教後確認綁定');
        return;
      }
      if (bindMember) {
        setBindUid(event.uid);
        notify('已讀取學生證，請核對學生後確認綁定');
        return;
      }
      if (memberEdit || toolEdit || returnLoan || confirmCheckout || manualEdit || registration)
        return;
      if (data.kiosk && page === 'home') setPage('checkout');
      if (!['checkout', 'returns', 'members'].includes(page) && !(data.kiosk && page === 'home')) {
        notify('已讀到學生證，請先進入借還或學生管理畫面');
        return;
      }
      if (!event.member) {
        if (data.kiosk && (Object.keys(cart).length || manualCart.length)) {
          notify('請先清空目前借用清單，再處理另一張學生證', true);
          return;
        }
        setUnknownUid(event.uid);
        setScanToken(event.bindingToken ?? '');
        if (data.kiosk) {
          setSelectedId('');
          setStudentNumber('');
          setRegistration('new');
        }
        notify('這張學生證尚未綁定，請由助教核對學生後綁定', true);
        return;
      }
      if (
        page === 'checkout' &&
        selectedId &&
        selectedId !== event.member.id &&
        (Object.keys(cart).length || manualCart.length)
      ) {
        notify('請先清空目前借用清單，再切換學生', true);
        return;
      }
      if (data.kiosk) {
        void execute(() => call<Snapshot>('kiosk.identify', { uid: event.uid })).then((result) => {
          if (result) {
            setSelectedId(result.value.members[0]?.id ?? '');
            setStudentNumber('');
          }
        });
      } else setSelectedId(event.member.id);
      setUnknownUid('');
      if (page === 'members') setQuery(event.member.studentNo);
      notify(`已辨識：${event.member.name}`);
    });
  }, [
    data?.session,
    data?.kiosk,
    showLogin,
    registration,
    page,
    bindMember,
    bindStaff,
    memberEdit,
    toolEdit,
    returnLoan,
    confirmCheckout,
    manualEdit,
    manualCart,
    selectedId,
    cart,
  ]);
  const admin = data?.session?.role === 'admin';
  const selected = data?.members.find((m) => m.id === selectedId);
  const cartItems: CartLine[] = [
    ...(data?.tools.filter((t) => cart[t.id]).map((t) => ({ ...t, quantity: cart[t.id] })) ?? []),
    ...manualCart,
  ];
  function changeMember(id: string) {
    if (id !== selectedId && cartItems.length) {
      notify('請先清空目前借用清單，再切換學生', true);
      return;
    }
    setSelectedId(id);
  }
  async function identifyStudent(number = studentNumber) {
    if (cartItems.length) {
      notify('請先清空目前借用清單，再切換學生', true);
      return;
    }
    if (!number.trim()) {
      notify('請輸入含 B／M 的完整學號', true);
      return;
    }
    if (data?.kiosk) {
      const result = await execute(() => call<Snapshot>('kiosk.identify', { studentNo: number }));
      setSelectedId(result?.value.members[0]?.id ?? '');
      setStudentNumber(number);
      if (!result) setRegistration('new');
      else if (unknownUid) setRegistration('link');
      else setRegistration(null);
    } else {
      const member = data?.members.find(
        (m) => m.studentNo.toUpperCase() === number.trim().toUpperCase(),
      );
      if (!member) {
        notify('找不到學生，請確認完整學號', true);
        return;
      }
      changeMember(member.id);
    }
  }
  async function chooseTile(tile: Tile) {
    if (tile.kind === 'internal') {
      setPage(tile.target as Page);
      return;
    }
    if (tile.kind === 'notice') {
      setNotice(tile);
      return;
    }
    await execute(() => call('tile.open', { id: tile.id }));
  }
  async function exportData(kind: string) {
    const result = await execute(() => call<string | null>('export', { kind }));
    if (result?.value) notify('匯出完成');
  }
  if (fatal)
    return (
      <div className="startup">
        <Wrench />
        <h1>無法開啟工作台</h1>
        <p>{fatal}</p>
        <button onClick={() => location.reload()}>重新載入</button>
      </div>
    );
  if (!data)
    return (
      <div className="startup">
        <Wrench className="spin" />
        <p>正在準備工廠工作台…</p>
      </div>
    );
  const toastView = toast && (
    <div role="status" className={`toast ${toast.error ? 'error' : ''}`}>
      {toast.error ? <CircleHelp size={18} /> : <Check size={18} />}
      <span>{toast.message}</span>
      <button aria-label="關閉提示" onClick={() => setToast(null)}>
        <X size={16} />
      </button>
    </div>
  );
  if (!data.session && (data.setupRequired || showLogin))
    return (
      <>
        <Auth snapshot={data} onLogin={setData} notify={notify} />
        {!data.setupRequired && (
          <button className="back-to-kiosk" onClick={() => setShowLogin(false)}>
            返回學生借還
          </button>
        )}
        {toastView}
      </>
    );
  if (data.kiosk)
    return (
      <StudentApp
        data={data}
        refresh={refresh}
        onManage={(target) => {
          loginTarget.current = target ?? 'home';
          setShowLogin(true);
        }}
      />
    );
  const filteredTools = data.tools.filter(
    (t) =>
      t.enabled &&
      includes(query, t.name, t.category) &&
      (category === '全部工具' ||
        (category === '速填工具' && t.quick) ||
        (category === '貴重工具' && t.valuable) ||
        category === t.category),
  );
  const memberResults = data.members.filter((m) =>
    includes(query, m.name, m.studentNo, m.phone, ...m.cards),
  );
  const loanResults = data.loans.filter(
    (l) =>
      includes(
        query,
        l.memberName,
        l.studentNo,
        l.phone,
        l.staffName,
        ...l.items.map((i) => i.toolName),
      ) &&
      (!onlyOpen || l.outstanding > 0),
  );
  const returnResults = data.loans.filter(
    (l) =>
      l.outstanding > 0 &&
      (!selectedId || l.memberId === selectedId) &&
      includes(query, l.memberName, l.studentNo, ...l.items.map((i) => i.toolName)),
  );
  const title = navigation.find((n) => n.page === page)!.label;
  const dateLabel = new Date().toLocaleDateString('zh-TW', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  });
  return (
    <div className="app-shell" aria-busy={busy}>
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-symbol">
            <Wrench size={23} />
          </span>
          <div className="brand-text">
            <span className="brand-name" title={data.settings.title}>
              {data.settings.title}
            </span>
            <small>TOOL MANAGEMENT NEO</small>
          </div>
        </div>
        <div className="workspace-label">工廠工作空間</div>
        <nav>
          {navigation
            .filter((n) => !data.kiosk || ['home', 'checkout', 'returns'].includes(n.page))
            .map(({ page: target, label, icon: Icon }, i) => (
              <React.Fragment key={target}>
                {i === 6 && <div className="nav-divider" />}
                <button
                  aria-label={label}
                  title={label}
                  className={page === target ? 'nav-item active' : 'nav-item'}
                  onClick={() => setPage(target)}
                >
                  <Icon size={19} />
                  <span>{label}</span>
                  {target === 'returns' && data.stats.outstanding > 0 && (
                    <em>{data.stats.outstanding}</em>
                  )}
                </button>
              </React.Fragment>
            ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="local-status">
            <span className="status-dot" /> 本機離線模式<small>資料儲存在此電腦</small>
          </div>
          <div className="profile">
            <span className="avatar">{data.session?.name.slice(0, 1) ?? '學'}</span>
            <div>
              <strong>{data.session?.name ?? '學生借還'}</strong>
              <small>{data.kiosk ? '選好項目後請助教確認' : admin ? '管理員' : '工廠助教'}</small>
            </div>
            <button
              aria-label={data.kiosk ? '管理登入' : '登出'}
              title={data.kiosk ? '管理登入' : '登出'}
              className="icon-button"
              onClick={() =>
                data.kiosk
                  ? setShowLogin(true)
                  : void execute(() => call('logout'), '已登出，回到學生借還')
              }
            >
              <LogOut size={17} />
            </button>
          </div>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div className="breadcrumb">
            <span className="factory-name" title={data.settings.title}>
              {data.settings.title}
            </span>
            <ChevronRight size={13} />
            <span>{title}</span>
          </div>
          <div className="topbar-right">
            {data.demo && <Badge tone="amber">示範資料</Badge>}
            <span className="date-label">{dateLabel}</span>
            <button
              className="reader-pill"
              onClick={() =>
                data.kiosk ? notify('讀卡機設定請由管理員登入後調整') : setPage('settings')
              }
              title={data.reader.message}
            >
              <span className={`status-dot ${data.reader.connected ? '' : 'offline'}`} />
              {data.reader.ready
                ? '讀卡機就緒'
                : data.reader.connected
                  ? '讀卡機已連接'
                  : '讀卡機未連接'}
            </button>
          </div>
        </header>
        <main key={page} className="management-content">
          <div className="page-heading">
            <div>
              <h1>{title}</h1>
              <p>
                {
                  (
                    {
                      home: '工具借還與管理功能。',
                      checkout: '確認學生與工具清單，由助教完成借用。',
                      returns: '查看目前未還的工具，支援分次與部分歸還。',
                      members: '維護學生資料與學生證綁定。',
                      tools: '整理工具分類、庫存與常用借用項目。',
                      history: '查詢與匯出借還紀錄。',
                      dashboard: '工具使用統計。',
                      settings: '首頁、帳號、讀卡機與資料備份。',
                    } as Record<Page, string>
                  )[page]
                }
              </p>
            </div>
            <div className="heading-actions">
              {page === 'home' && admin && (
                <button onClick={() => setPage('settings')}>
                  <Pencil size={15} /> 編輯工作台
                </button>
              )}
              {page === 'members' && (
                <>
                  <button disabled={busy} onClick={() => void exportData('members')}>
                    <Download size={15} /> 匯出
                  </button>
                  <button className="primary" onClick={() => setMemberEdit({ enabled: 1 })}>
                    <Plus size={17} /> 新增學生
                  </button>
                </>
              )}
              {page === 'tools' && admin && (
                <button
                  className="primary"
                  onClick={() =>
                    setToolEdit({ total: 1, category: '一般工具', enabled: 1, quick: 1 })
                  }
                >
                  <Plus size={17} /> 新增工具
                </button>
              )}
              {page === 'history' && (
                <button disabled={busy} onClick={() => void exportData('loans')}>
                  <Download size={15} /> 匯出借用紀錄
                </button>
              )}
            </div>
          </div>
          {(page === 'home' || page === 'dashboard') && (
            <>
              <div className="stats-grid">
                <Stat
                  label="目前借出工具"
                  value={data.stats.outstanding}
                  detail="件"
                  icon={Wrench}
                />
                <Stat
                  label="借用中的學生"
                  value={data.stats.borrowers}
                  detail="人"
                  icon={Users}
                  tone="blue"
                />
                <Stat
                  label="今日借用單"
                  value={data.stats.today}
                  detail="筆"
                  icon={ArrowUpRight}
                  tone="violet"
                />
                <Stat
                  label="逾期借用單"
                  value={data.stats.overdue}
                  detail="筆"
                  icon={Clock3}
                  tone="amber"
                />
              </div>
            </>
          )}
          {page === 'home' && (
            <>
              {data.settings.announcement && (
                <p className="notice-content">{data.settings.announcement}</p>
              )}
              <div className="section-heading">
                <h2>功能入口</h2>
              </div>
              <div className="tiles-grid">
                {data.tiles
                  .filter((t) => t.enabled)
                  .sort((a, b) => a.order - b.order)
                  .map((tile) => {
                    const Icon =
                      tile.kind === 'url'
                        ? ExternalLink
                        : tile.kind === 'file'
                          ? FileText
                          : tile.kind === 'notice'
                            ? CircleHelp
                            : tile.target === 'members'
                              ? Users
                              : tile.target === 'returns'
                                ? ArrowDownLeft
                                : tile.target === 'history'
                                  ? History
                                  : Wrench;
                    return (
                      <button
                        className={`tile ${tile.color}`}
                        key={tile.id}
                        onClick={() => void chooseTile(tile)}
                      >
                        <span className="tile-icon">
                          <Icon size={24} />
                        </span>
                        <ArrowUpRight className="tile-arrow" size={19} />
                        <strong>{tile.title}</strong>
                        <p>{tile.subtitle}</p>
                      </button>
                    );
                  })}
                {!data.tiles.some((t) => t.enabled) && (
                  <Empty title="工作台還沒有圖塊" detail="管理員可到系統設定新增快捷入口。" />
                )}
              </div>
              <section className="panel recent">
                <div className="section-heading">
                  <h2>最近借用</h2>
                  <button
                    className="text-button"
                    onClick={() => setPage(data.kiosk ? 'returns' : 'history')}
                  >
                    {data.kiosk ? '我的未還工具' : '查看全部'} <ArrowRight size={15} />
                  </button>
                </div>
                <LoanTable loans={data.recent} />
                {!data.recent.length && <Empty title="沒有借用紀錄" />}
              </section>
            </>
          )}
          {unknownUid && (
            <div className="banner">
              <Radio size={20} />
              <div>
                <strong>這張學生證尚未綁定</strong>
                <p>
                  UID：<code>{unknownUid}</code>。請先核對學生姓名與學號。
                </p>
              </div>
              <button
                onClick={() => {
                  if (data.kiosk) {
                    setRegistration(selected ? 'link' : 'new');
                    return;
                  }
                  setPage('members');
                  setBindUid(unknownUid);
                }}
              >
                {data.kiosk ? '核對學號與學生證' : '前往學生管理'}
              </button>
              <button
                className="icon-button"
                aria-label="關閉未綁定提示"
                onClick={() => {
                  setUnknownUid('');
                  if (data.kiosk) void call('kiosk.card.dismiss');
                }}
              >
                <X size={16} />
              </button>
            </div>
          )}
          {(page === 'checkout' || page === 'returns') && (
            <div className="student-selector panel">
              <span className="reader-icon">
                <Radio size={24} />
              </span>
              <div className="student-select-fields">
                <strong>刷學生證，或手動選擇學生</strong>
                <form
                  className="student-number-entry"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void identifyStudent();
                  }}
                >
                  <input
                    aria-label="完整學號"
                    placeholder="輸入含 B／M 的完整學號"
                    value={studentNumber}
                    maxLength={40}
                    onChange={(e) => setStudentNumber(e.target.value)}
                  />
                  <button disabled={busy} type="submit">
                    辨識學號
                  </button>
                </form>
                {!data.kiosk && (
                  <select
                    aria-label="選擇借用學生"
                    value={selectedId}
                    onChange={(e) => changeMember(e.target.value)}
                  >
                    <option value="">
                      {page === 'returns' ? '顯示所有未還學生' : '請選擇學生'}
                    </option>
                    {data.members
                      .filter((m) => page === 'returns' || m.enabled)
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.studentNo} · {m.name}
                          {m.enabled ? '' : '（已停用）'}
                        </option>
                      ))}
                  </select>
                )}
              </div>
              {selected && (
                <div className="student-summary">
                  <strong>{selected.name}</strong>
                  <span>{selected.department || selected.studentNo}</span>
                  <Badge tone={selected.outstanding ? 'amber' : 'mint'}>
                    未還 {selected.outstanding} 件
                  </Badge>
                </div>
              )}
              <span className="selector-hint">
                {data.reader.ready ? '讀卡機就緒，可直接刷卡' : '未連接讀卡機時可輸入完整學號'}
              </span>
              {data.kiosk && (
                <button
                  disabled={busy}
                  onClick={() =>
                    void execute(() => call('kiosk.reset')).then(() => {
                      setSelectedId('');
                      setCart({});
                      setManualCart([]);
                      setStudentNumber('');
                      setReviewerId('');
                      setPage('home');
                    })
                  }
                >
                  下一位學生
                </button>
              )}
            </div>
          )}
          {page === 'checkout' && (
            <div className="checkout-layout">
              <section className="panel catalog">
                <div className="section-heading">
                  <h2>選擇工具</h2>
                  <button className="text-button" onClick={() => setManualEdit(true)}>
                    <Plus size={15} /> 手動新增項目
                  </button>
                </div>
                <SearchBox value={query} onChange={setQuery} placeholder="搜尋工具名稱、分類" />
                <div className="chips">
                  {[
                    '全部工具',
                    '速填工具',
                    '貴重工具',
                    ...new Set(data.tools.filter((t) => t.enabled).map((t) => t.category)),
                  ].map((c) => (
                    <button
                      key={c}
                      className={category === c ? 'selected' : ''}
                      onClick={() => setCategory(c)}
                    >
                      {c}
                    </button>
                  ))}
                </div>
                <div className="tool-grid">
                  {filteredTools.map((tool) => (
                    <button
                      className="tool-card"
                      key={tool.id}
                      disabled={tool.available <= (cart[tool.id] || 0)}
                      onClick={() =>
                        setCart((old) => ({ ...old, [tool.id]: (old[tool.id] || 0) + 1 }))
                      }
                    >
                      <span className="tool-card-top">
                        <span className="tool-drawing">
                          <Wrench size={28} strokeWidth={1.5} />
                        </span>
                        {!!tool.valuable && <Badge tone="amber">貴重</Badge>}
                      </span>
                      <strong>{tool.name}</strong>
                      <small>{tool.category}</small>
                      <span className="tool-card-bottom">
                        <span>
                          可借 <b>{tool.available - (cart[tool.id] || 0)}</b> / {tool.total}
                        </span>
                        <span className="add-tool">
                          <Plus size={16} />
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
                {!filteredTools.length && (
                  <Empty
                    title="沒有符合的工具"
                    detail={
                      data.tools.length
                        ? '試試其他名稱或分類。'
                        : '請先由管理員新增工具並設定庫存。'
                    }
                  />
                )}
              </section>
              <aside className="panel checkout-cart">
                <div className="section-heading">
                  <h2>本次借用</h2>
                  <Badge>{cartItems.reduce((s, t) => s + t.quantity, 0)} 件</Badge>
                </div>
                {!cartItems.length ? (
                  <Empty title="借用清單是空的" detail="從左側選擇需要的工具。" />
                ) : (
                  <>
                    <div className="cart-items">
                      {cartItems.map((t) => (
                        <div className="cart-item" key={t.id}>
                          <div>
                            <strong>{t.name}</strong>
                            <small>{t.category}</small>
                          </div>
                          <input
                            aria-label={`${t.name}借用數量`}
                            type="number"
                            min={1}
                            max={t.available}
                            value={t.quantity}
                            onChange={(e) =>
                              t.manual
                                ? setManualCart((old) =>
                                    old.map((item) =>
                                      item.id === t.id
                                        ? { ...item, quantity: Number(e.target.value) }
                                        : item,
                                    ),
                                  )
                                : setCart((old) => ({ ...old, [t.id]: Number(e.target.value) }))
                            }
                          />
                          <button
                            className="icon-button"
                            aria-label={`移除${t.name}`}
                            onClick={() =>
                              t.manual
                                ? setManualCart((old) => old.filter((item) => item.id !== t.id))
                                : setCart((old) => {
                                    const next = { ...old };
                                    delete next[t.id];
                                    return next;
                                  })
                            }
                          >
                            <X size={16} />
                          </button>
                        </div>
                      ))}
                    </div>
                    <button
                      className="text-button"
                      onClick={() => {
                        setCart({});
                        setManualCart([]);
                      }}
                    >
                      清空清單
                    </button>
                  </>
                )}
                <Field label="預計歸還時間（選填）">
                  <input
                    type="datetime-local"
                    value={dueAt}
                    onChange={(e) => setDueAt(e.target.value)}
                  />
                </Field>
                <Field label="借用備註（選填）">
                  <textarea
                    maxLength={1000}
                    rows={2}
                    value={note}
                    placeholder="例如：課程、用途或特殊說明"
                    onChange={(e) => setNote(e.target.value)}
                  />
                </Field>
                <div className="checkout-summary">
                  <span>審核助教</span>
                  <strong>{data.session?.name ?? '選好項目後由助教確認'}</strong>
                </div>
                <button
                  className="primary large"
                  disabled={
                    busy ||
                    !selected?.enabled ||
                    !cartItems.length ||
                    cartItems.some(
                      (t) =>
                        !Number.isSafeInteger(t.quantity) ||
                        t.quantity < 1 ||
                        t.quantity > t.available,
                    )
                  }
                  onClick={() => {
                    requestRef.current = crypto.randomUUID();
                    setConfirmCheckout(true);
                  }}
                >
                  確認借用 <ArrowRight size={18} />
                </button>
                <small className="muted">請核對學生與數量後完成借用。</small>
              </aside>
            </div>
          )}
          {page === 'returns' && (
            <section className="panel">
              <div className="toolbar">
                <SearchBox value={query} onChange={setQuery} placeholder="搜尋未還學生或工具" />
                <span className="muted">{returnResults.length} 筆尚未還清</span>
              </div>
              <div className="return-grid">
                {returnResults.slice(0, 100).map((loan) => (
                  <article className="return-card" key={loan.id}>
                    <div className="return-card-heading">
                      <span className="avatar">{loan.memberName.slice(0, 1)}</span>
                      <div>
                        <strong>{loan.memberName}</strong>
                        <small>{loan.studentNo}</small>
                      </div>
                      <Badge
                        tone={loan.dueAt && Date.parse(loan.dueAt) < Date.now() ? 'amber' : 'blue'}
                      >
                        {loan.outstanding} 件未還
                      </Badge>
                    </div>
                    <div className="return-tools">
                      {loan.items
                        .filter((i) => i.quantity > i.returned)
                        .map((i) => (
                          <div key={i.id}>
                            <span>{i.toolName}</span>
                            <strong>× {i.quantity - i.returned}</strong>
                          </div>
                        ))}
                    </div>
                    <small className="muted">借出 {formatDate(loan.borrowedAt)}</small>
                    {loan.dueAt && (
                      <small className="muted">預計歸還 {formatDate(loan.dueAt)}</small>
                    )}
                    <button className="primary" onClick={() => setReturnLoan(loan)}>
                      <ArrowDownLeft size={16} /> 辦理歸還
                    </button>
                  </article>
                ))}
              </div>
              {returnResults.length > 100 && (
                <p className="muted">顯示前 100 筆，請選擇學生或輸入搜尋縮小範圍。</p>
              )}
              {!returnResults.length && <Empty title="沒有符合條件的未還工具" />}
            </section>
          )}
          {page === 'members' && (
            <section className="panel">
              <div className="toolbar">
                <SearchBox
                  value={query}
                  onChange={(q) => {
                    setQuery(q);
                    setHistoryPage(1);
                  }}
                  placeholder="搜尋學號、姓名、電話或 UID"
                />
                <button
                  disabled={busy}
                  onClick={() =>
                    void execute(async () => {
                      const result = await call<{
                        added: number;
                        updated: number;
                        errors: string[];
                      } | null>('members.import');
                      if (result)
                        notify(
                          `新增 ${result.added} 筆、更新 ${result.updated} 筆${result.errors.length ? '；' + result.errors.slice(0, 3).join('；') : ''}`,
                          !!result.errors.length,
                        );
                    })
                  }
                >
                  <Download size={15} /> 匯入 CSV
                </button>
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>學生</th>
                      <th>學號／系級</th>
                      <th>聯絡電話</th>
                      <th>學生證</th>
                      <th>未還</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {memberResults.slice((historyPage - 1) * 20, historyPage * 20).map((member) => (
                      <tr key={member.id}>
                        <td>
                          <strong>{member.name}</strong>
                          {!member.enabled && <Badge tone="gray">停用</Badge>}
                        </td>
                        <td>
                          <span className="mono">{member.studentNo}</span>
                          <small>{member.department || '未填系級'}</small>
                        </td>
                        <td>{member.phone || '—'}</td>
                        <td>
                          {member.cards.length ? (
                            <Badge>已綁定 {member.cards.length} 張</Badge>
                          ) : (
                            <Badge tone="gray">未綁定</Badge>
                          )}
                        </td>
                        <td>
                          {member.outstanding ? (
                            <Badge tone="amber">{member.outstanding} 件</Badge>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td>
                          <div className="row-actions">
                            <button
                              aria-label={`編輯${member.name}`}
                              onClick={() => setMemberEdit(member)}
                            >
                              <Pencil size={14} /> 編輯
                            </button>
                            <button
                              disabled={!member.enabled}
                              aria-label={`綁定${member.name}學生證`}
                              onClick={() => {
                                setBindMember(member);
                                if (!bindUid) setBindUid('');
                              }}
                            >
                              <Radio size={14} /> 卡片
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!memberResults.length && (
                <Empty title="尚未找到學生" detail="新增學生或從 CSV 匯入成員名單。" />
              )}
              <Pagination
                page={historyPage}
                total={memberResults.length}
                onChange={setHistoryPage}
              />
            </section>
          )}
          {page === 'tools' && (
            <section className="panel">
              <div className="toolbar">
                <SearchBox value={query} onChange={setQuery} placeholder="搜尋工具名稱或分類" />
                <span className="muted">
                  {data.tools.length} 種工具 · 已停用的工具會保留歷史紀錄
                </span>
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>工具</th>
                      <th>分類</th>
                      <th>總數</th>
                      <th>可借／借出</th>
                      <th>標記</th>
                      <th>狀態</th>
                      {admin && <th>操作</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {data.tools
                      .filter((t) => includes(query, t.name, t.category))
                      .map((tool) => (
                        <tr key={tool.id}>
                          <td>
                            <strong>{tool.name}</strong>
                            {tool.note && <small className="cell-note">{tool.note}</small>}
                          </td>
                          <td>{tool.category}</td>
                          <td>{tool.total}</td>
                          <td>
                            <span className={tool.available ? 'stock-number' : 'muted'}>
                              {tool.available}
                            </span>
                            <span className="muted"> / 借出 {tool.total - tool.available}</span>
                          </td>
                          <td>
                            {!!tool.valuable && <Badge tone="amber">貴重</Badge>}{' '}
                            {!!tool.quick && <Badge tone="blue">速填</Badge>}
                          </td>
                          <td>
                            <Badge tone={tool.enabled ? 'mint' : 'gray'}>
                              {tool.enabled ? '啟用' : '停用'}
                            </Badge>
                          </td>
                          {admin && (
                            <td>
                              <button
                                aria-label={`編輯${tool.name}`}
                                onClick={() => setToolEdit(tool)}
                              >
                                <Pencil size={14} /> 編輯
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
              {!data.tools.length && (
                <Empty title="建立工廠的工具清單" detail="請新增工具名稱、分類與庫存。" />
              )}
            </section>
          )}
          {page === 'history' && (
            <section className="panel">
              <div className="toolbar">
                <SearchBox
                  value={query}
                  onChange={(q) => {
                    setQuery(q);
                    setHistoryPage(1);
                  }}
                  placeholder="搜尋學生、工具、學號或助教"
                />
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={onlyOpen}
                    onChange={(e) => {
                      setOnlyOpen(e.target.checked);
                      setHistoryPage(1);
                    }}
                  />{' '}
                  只看尚未還清
                </label>
                <button disabled={busy} onClick={() => void exportData('returns')}>
                  匯出歸還明細
                </button>
              </div>
              <LoanTable
                loans={loanResults.slice((historyPage - 1) * 20, historyPage * 20)}
                onDetail={setReturnLoan}
                fullHistory
              />
              {!loanResults.length && <Empty title="沒有符合的紀錄" />}
              <Pagination page={historyPage} total={loanResults.length} onChange={setHistoryPage} />
            </section>
          )}
          {page === 'dashboard' && (
            <div className="dashboard-grid">
              <section className="panel">
                <div className="section-heading">
                  <h2>分類使用情況</h2>
                  <span>目前借出 / 總庫存</span>
                </div>
                {[...new Set(data.tools.map((t) => t.category))].map((c) => {
                  const tools = data.tools.filter((t) => t.category === c);
                  const total = tools.reduce((s, t) => s + t.total, 0),
                    out = tools.reduce((s, t) => s + t.total - t.available, 0);
                  return (
                    <div className="usage-row" key={c}>
                      <div>
                        <strong>{c}</strong>
                        <span>
                          {out} / {total}
                        </span>
                      </div>
                      <div className="progress-track">
                        <span
                          style={{ width: `${total ? Math.min(100, (out / total) * 100) : 0}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
                {!data.tools.length && <Empty title="尚無工具資料" />}
              </section>
              <section className="panel">
                <div className="section-heading">
                  <h2>常用工具</h2>
                  <Badge tone="blue">歷史借用件數</Badge>
                </div>
                {data.tools
                  .map((t) => ({
                    ...t,
                    count: data.loans
                      .flatMap((l) => l.items)
                      .filter((i) => i.toolId === t.id)
                      .reduce((s, i) => s + i.quantity, 0),
                  }))
                  .sort((a, b) => b.count - a.count)
                  .slice(0, 8)
                  .map((tool, i) => (
                    <div className="ranking" key={tool.id}>
                      <span>{String(i + 1).padStart(2, '0')}</span>
                      <strong>{tool.name}</strong>
                      <b>
                        {tool.count}
                        <small> 件</small>
                      </b>
                    </div>
                  ))}
              </section>
            </div>
          )}
          {page === 'settings' && (
            <SettingsPage
              onBindStaff={(staff) => {
                setBindStaff(staff);
                setBindUid('');
              }}
              key={data.session?.id}
              data={data}
              admin={!!admin}
              busy={busy}
              execute={execute}
              notify={notify}
            />
          )}
          <footer>
            <span>TOOL MANAGEMENT NEO</span>
            <span>v0.1.0</span>
          </footer>
        </main>
      </div>
      {memberEdit && (
        <MemberForm
          member={memberEdit}
          busy={busy}
          onClose={() => setMemberEdit(null)}
          onSave={async (input) => {
            if (await execute(() => call('member.save', input), '學生資料已儲存'))
              setMemberEdit(null);
          }}
        />
      )}
      {toolEdit && (
        <ToolForm
          tool={toolEdit}
          busy={busy}
          onClose={() => setToolEdit(null)}
          onSave={async (input) => {
            if (await execute(() => call('tool.save', input), '工具資料已儲存')) setToolEdit(null);
          }}
        />
      )}
      {bindStaff && (
        <Modal
          title="綁定助教卡"
          onClose={() => {
            setBindStaff(null);
            setBindUid('');
          }}
        >
          <h3>{bindStaff.name}</h3>
          <p>請刷助教的卡片。</p>
          {bindUid && (
            <p>
              UID：<code>{bindUid}</code>
            </p>
          )}
          <div className="modal-actions">
            <button
              onClick={() => {
                setBindStaff(null);
                setBindUid('');
              }}
            >
              取消
            </button>
            <button
              className="primary"
              disabled={busy || !bindUid}
              onClick={() =>
                void execute(
                  () => call('staff.card.bind', { staffId: bindStaff.id, uid: bindUid }),
                  '助教卡已綁定',
                ).then((result) => {
                  if (result) {
                    setBindStaff(null);
                    setBindUid('');
                  }
                })
              }
            >
              確認綁定助教卡
            </button>
          </div>
        </Modal>
      )}
      {bindMember && (
        <Modal
          title="學生證綁定"
          onClose={() => {
            setBindMember(null);
            setBindUid('');
          }}
        >
          <div className="binding-student">
            <span className="avatar">{bindMember.name.slice(0, 1)}</span>
            <div>
              <strong>{bindMember.name}</strong>
              <p>{bindMember.studentNo}</p>
            </div>
          </div>
          <div className="scan-zone">
            <Radio size={36} />
            <strong>請將學生證靠近讀卡機</strong>
            <span>{data.reader.message}</span>
          </div>
          <Field
            label="學生證 UID（十六進位）"
            hint="保留前導零；4、7 或 10 位元組。也可手動輸入。"
          >
            <input
              autoFocus
              className="mono"
              value={bindUid}
              maxLength={40}
              onChange={(e) => setBindUid(e.target.value)}
              placeholder="例如：04A1B2C3"
            />
          </Field>
          {data.members
            .find((m) => m.id === bindMember.id)
            ?.cards.map((uid) => (
              <div className="existing-card" key={uid}>
                <code>{uid}</code>
                <button
                  disabled={busy}
                  onClick={() => void execute(() => call('card.revoke', { uid }), '卡片已停用')}
                >
                  <X size={14} /> 停用這張卡
                </button>
              </div>
            ))}
          <p className="muted">綁定前請核對學生本人、學號與姓名。換卡時請先停用舊卡。</p>
          <div className="modal-actions">
            <button
              onClick={() => {
                setBindMember(null);
                setBindUid('');
              }}
            >
              取消
            </button>
            <button
              className="primary"
              disabled={busy || !bindUid.trim()}
              onClick={() =>
                void (async () => {
                  if (
                    await execute(
                      () => call('card.bind', { memberId: bindMember.id, uid: bindUid }),
                      '學生證綁定完成',
                    )
                  ) {
                    setBindMember(null);
                    setBindUid('');
                    setUnknownUid('');
                  }
                })()
              }
            >
              確認綁定
            </button>
          </div>
        </Modal>
      )}
      {confirmCheckout && selected && (
        <Modal title="確認工具借用" onClose={() => setConfirmCheckout(false)}>
          <div className="confirm-person">
            <Badge>借用學生</Badge>
            <h3>
              {selected.name} <small>{selected.studentNo}</small>
            </h3>
          </div>
          {cartItems.map((t) => (
            <div className="confirm-line" key={t.id}>
              <span>{t.name}</span>
              <strong>× {t.quantity}</strong>
            </div>
          ))}
          <div className="confirm-line">
            <span>審核助教</span>
            {data.kiosk ? (
              <select
                aria-label="借用審核助教"
                value={reviewerId}
                onChange={(e) => setReviewerId(e.target.value)}
              >
                <option value="">請助教核對後選擇姓名</option>
                {data.staff
                  .filter((s) => s.enabled)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
            ) : (
              <strong>{data.session?.name}</strong>
            )}
          </div>
          <p className="muted">請確認工具已交付給正確學生。</p>
          <div className="modal-actions">
            <button disabled={busy} onClick={() => setConfirmCheckout(false)}>
              返回修改
            </button>
            <button
              className="primary"
              disabled={busy || (data.kiosk && !reviewerId)}
              onClick={() =>
                void (async () => {
                  if (
                    await execute(
                      () =>
                        call(data.kiosk ? 'kiosk.checkout' : 'loan.checkout', {
                          ...(data.kiosk ? { reviewerId } : { memberId: selected.id }),
                          items: cartItems
                            .filter((t) => !t.manual)
                            .map((t) => ({ toolId: t.id, quantity: t.quantity })),
                          manualItems: manualCart.map((t) => ({
                            name: t.name,
                            quantity: t.quantity,
                          })),
                          dueAt: dueAt ? new Date(`${dueAt}:00+08:00`).toISOString() : undefined,
                          note,
                          requestId: requestRef.current,
                        }),
                      '借用完成，工具已登記',
                    )
                  ) {
                    setCart({});
                    setManualCart([]);
                    setNote('');
                    setDueAt('');
                    setConfirmCheckout(false);
                    setSelectedId('');
                    setReviewerId('');
                    setStudentNumber('');
                    if (data.kiosk) setPage('home');
                  }
                })()
              }
            >
              完成借用
            </button>
          </div>
        </Modal>
      )}
      {registration && data.kiosk && (
        <StudentRegistration
          initialNumber={studentNumber}
          uid={unknownUid}
          existing={registration === 'link' ? selected : undefined}
          staff={data.staff}
          busy={busy}
          onLookup={(number) => identifyStudent(number)}
          onClose={() => {
            setRegistration(null);
            setUnknownUid('');
            void call('kiosk.card.dismiss');
          }}
          onSave={async (input) => {
            const result = await execute(
              () =>
                call<Snapshot>(
                  registration === 'link' ? 'kiosk.card.bind' : 'kiosk.register',
                  registration === 'link'
                    ? { reviewerId: input.reviewerId, scanToken }
                    : { ...input, ...(unknownUid ? { scanToken } : {}) },
                ),
              registration === 'link' ? '學生證已綁定' : '學生資料已建立',
            );
            if (result) {
              setSelectedId(result.value.members[0]?.id ?? '');
              setStudentNumber('');
              setUnknownUid('');
              setRegistration(null);
            }
          }}
        />
      )}
      {returnLoan && (
        <ReturnForm
          loan={data.loans.find((l) => l.id === returnLoan.id) ?? returnLoan}
          busy={busy}
          reviewers={data.kiosk ? data.staff : undefined}
          onClose={() => setReturnLoan(null)}
          onReturn={async (items, returnNote, requestId, returnReviewerId) => {
            if (
              await execute(
                () =>
                  call(data.kiosk ? 'kiosk.return' : 'loan.return', {
                    items,
                    note: returnNote,
                    requestId,
                    ...(data.kiosk ? { reviewerId: returnReviewerId } : {}),
                  }),
                '歸還完成，庫存已更新',
              )
            ) {
              setReturnLoan(null);
              if (data.kiosk) {
                setSelectedId('');
                setStudentNumber('');
                setPage('home');
              }
            }
          }}
        />
      )}
      {notice && (
        <Modal title={notice.title} onClose={() => setNotice(null)}>
          <p className="notice-content">{notice.subtitle}</p>
          <div className="modal-actions">
            <button className="primary" onClick={() => setNotice(null)}>
              知道了
            </button>
          </div>
        </Modal>
      )}
      {manualEdit && (
        <ManualItemForm
          onClose={() => setManualEdit(false)}
          onSave={(name, quantity) => {
            if (
              data.tools.some(
                (tool) => tool.name.toLocaleLowerCase() === name.trim().toLocaleLowerCase(),
              )
            ) {
              notify('這個工具已在清單中，請從工具清單選擇', true);
              return;
            }
            setManualCart((old) => [
              ...old,
              {
                id: `manual:${crypto.randomUUID()}`,
                name: name.trim(),
                quantity,
                manual: true,
                category: '手動項目 · 不扣庫存',
                total: 99999,
                available: 99999,
                valuable: 0,
                quick: 0,
                enabled: 1,
                note: '',
              },
            ]);
            setManualEdit(false);
          }}
        />
      )}
      {toastView}
    </div>
  );
}

function ManualItemForm({
  onClose,
  onSave,
}: {
  onClose: () => void;
  onSave: (name: string, quantity: number) => void;
}) {
  const [name, setName] = useState(''),
    [quantity, setQuantity] = useState(1);
  return (
    <Modal title="手動新增借用項目" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSave(name, quantity);
        }}
      >
        <p className="muted">適用尚未列入工具清單的借用物品。會留下借還紀錄，不扣除工具庫存。</p>
        <Field label="項目名稱">
          <input
            autoFocus
            required
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <Field label="借用數量">
          <input
            type="number"
            required
            min={1}
            max={99999}
            value={quantity}
            onChange={(event) => setQuantity(Number(event.target.value))}
          />
        </Field>
        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            取消
          </button>
          <button className="primary">加入借用清單</button>
        </div>
      </form>
    </Modal>
  );
}

function LoanTable({
  loans,
  onDetail,
  fullHistory = false,
}: {
  loans: Loan[];
  onDetail?: (loan: Loan) => void;
  fullHistory?: boolean;
}) {
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>借用學生</th>
            <th>工具項目</th>
            <th>借出時間</th>
            <th>審核助教</th>
            {fullHistory && <th>歸還紀錄</th>}
            <th>狀態</th>
            {onDetail && <th>明細</th>}
          </tr>
        </thead>
        <tbody>
          {loans.map((loan) => (
            <tr key={loan.id}>
              <td>
                <strong>{loan.memberName}</strong>
                <small className="mono">{loan.studentNo}</small>
                {fullHistory && loan.phone && <small>電話 {loan.phone}</small>}
              </td>
              <td>
                {(fullHistory ? loan.items : loan.items.slice(0, 2)).map((i) => (
                  <div key={i.id}>
                    {i.toolName} <span className="muted">× {i.quantity}</span>
                  </div>
                ))}
                {!fullHistory && loan.items.length > 2 && (
                  <small>另有 {loan.items.length - 2} 項工具</small>
                )}
                {!!loan.legacy && <small>舊版移轉</small>}
              </td>
              <td className="nowrap">{formatDate(loan.borrowedAt)}</td>
              <td>{loan.staffName || '—'}</td>
              {fullHistory && (
                <td>
                  {loan.items.flatMap((item) =>
                    item.returns.map((event) => (
                      <div key={event.id}>
                        {item.toolName} × {event.quantity}
                        <small>
                          {formatDate(event.returnedAt)} · {event.staffName}
                        </small>
                      </div>
                    )),
                  )}
                </td>
              )}
              <td>
                <Badge tone={loan.outstanding ? 'blue' : 'mint'}>
                  {loan.outstanding ? `未還 ${loan.outstanding} 件` : '已歸還'}
                </Badge>
              </td>
              {onDetail && (
                <td>
                  <button
                    aria-label={`查看${loan.memberName}借用明細`}
                    onClick={() => onDetail(loan)}
                  >
                    <MoreHorizontal size={18} />
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function MemberForm({
  member,
  busy,
  onClose,
  onSave,
}: {
  member: Partial<Member>;
  busy: boolean;
  onClose: () => void;
  onSave: (input: unknown) => Promise<void>;
}) {
  const [form, setForm] = useState({
    id: member.id,
    studentNo: member.studentNo ?? '',
    name: member.name ?? '',
    phone: member.phone ?? '',
    department: member.department ?? '',
    enabled: member.enabled !== 0,
  });
  return (
    <Modal title={member.id ? '編輯學生資料' : '新增學生'} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void onSave(form);
        }}
      >
        <div className="form-grid">
          <Field label="學號">
            <input
              autoFocus
              required
              maxLength={40}
              value={form.studentNo}
              onChange={(e) => setForm({ ...form, studentNo: e.target.value })}
            />
          </Field>
          <Field label="姓名">
            <input
              required
              maxLength={80}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </Field>
          <Field label="聯絡電話">
            <input
              type="tel"
              maxLength={40}
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
          </Field>
          <Field label="系級">
            <input
              maxLength={80}
              value={form.department}
              onChange={(e) => setForm({ ...form, department: e.target.value })}
            />
          </Field>
        </div>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={form.enabled}
            onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
          />{' '}
          啟用學生借用資格
        </label>
        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            取消
          </button>
          <button className="primary" disabled={busy}>
            儲存學生
          </button>
        </div>
      </form>
    </Modal>
  );
}
function ToolForm({
  tool,
  busy,
  onClose,
  onSave,
}: {
  tool: Partial<Tool>;
  busy: boolean;
  onClose: () => void;
  onSave: (input: unknown) => Promise<void>;
}) {
  const [form, setForm] = useState({
    id: tool.id,
    name: tool.name ?? '',
    category: tool.category ?? '一般工具',
    total: tool.total ?? 1,
    valuable: !!tool.valuable,
    quick: !!tool.quick,
    enabled: tool.enabled !== 0,
    note: tool.note ?? '',
  });
  return (
    <Modal title={tool.id ? '編輯工具' : '新增工具'} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void onSave(form);
        }}
      >
        <Field label="工具名稱">
          <input
            autoFocus
            required
            maxLength={100}
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </Field>
        <div className="form-grid">
          <Field label="分類">
            <input
              required
              maxLength={50}
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
            />
          </Field>
          <Field label="總庫存數量">
            <input
              type="number"
              required
              min={0}
              max={99999}
              value={form.total}
              onChange={(e) => setForm({ ...form, total: Number(e.target.value) })}
            />
          </Field>
        </div>
        <div className="checkbox-row">
          {(['valuable', 'quick', 'enabled'] as const).map((key, i) => (
            <label key={key} className="checkbox">
              <input
                type="checkbox"
                checked={form[key]}
                onChange={(e) => setForm({ ...form, [key]: e.target.checked })}
              />
              {['貴重工具', '速填工具', '啟用借用'][i]}
            </label>
          ))}
        </div>
        <Field label="備註">
          <textarea
            maxLength={500}
            value={form.note}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
          />
        </Field>
        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            取消
          </button>
          <button className="primary" disabled={busy}>
            儲存工具
          </button>
        </div>
      </form>
    </Modal>
  );
}
function StudentRegistration({
  initialNumber,
  uid,
  existing,
  staff,
  busy,
  onClose,
  onLookup,
  onSave,
}: {
  initialNumber: string;
  uid: string;
  existing?: Member;
  staff: Staff[];
  busy: boolean;
  onClose: () => void;
  onLookup: (number: string) => Promise<void>;
  onSave: (input: {
    studentNo: string;
    name: string;
    phone: string;
    reviewerId: string;
    bindPendingCard: boolean;
  }) => Promise<void>;
}) {
  const [form, setForm] = useState({
    studentNo: initialNumber,
    name: '',
    phone: '',
    reviewerId: '',
    bindPendingCard: false,
  });
  return (
    <Modal
      title={existing ? '將剛刷的卡片綁定到既有學生？' : '找不到使用者，建立學生資料'}
      onClose={onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void onSave(form);
        }}
      >
        {existing ? (
          <div className="binding-student">
            <strong>{existing.name}</strong>
            <span>{existing.studentNo}</span>
          </div>
        ) : (
          <>
            <Field label="完整學號">
              <input
                required
                maxLength={40}
                value={form.studentNo}
                onChange={(e) => setForm({ ...form, studentNo: e.target.value })}
              />
            </Field>
            {!!uid && (
              <button type="button" onClick={() => void onLookup(form.studentNo)}>
                查詢既有學號
              </button>
            )}
            <Field label="姓名">
              <input
                required
                maxLength={80}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </Field>
            <Field label="電話（選填）">
              <input
                maxLength={40}
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
            </Field>
          </>
        )}
        {!!uid && (
          <p>
            剛刷的學生證 UID：<code>{uid}</code>
          </p>
        )}
        {!!uid && !existing && (
          <label className="check-label">
            <input
              type="checkbox"
              checked={form.bindPendingCard}
              onChange={(e) => setForm({ ...form, bindPendingCard: e.target.checked })}
            />
            同時將剛刷的學生證綁定到這個學號
          </label>
        )}
        <Field label="確認助教">
          <select
            aria-label="確認助教"
            required
            value={form.reviewerId}
            onChange={(e) => setForm({ ...form, reviewerId: e.target.value })}
          >
            <option value="">請助教核對學號、姓名與卡片</option>
            {staff
              .filter((s) => s.enabled)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </select>
        </Field>
        <p className="muted">請交由助教核對後確認；取消不會新增或綁定。</p>
        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            {existing ? '暫不綁定' : '取消'}
          </button>
          <button
            className="primary"
            disabled={
              busy ||
              !form.reviewerId ||
              (!existing && (!form.studentNo.trim() || !form.name.trim()))
            }
          >
            {existing ? '助教確認綁定' : '助教確認建立'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function ReturnForm({
  loan,
  busy,
  reviewers,
  onClose,
  onReturn,
}: {
  loan: Loan;
  busy: boolean;
  reviewers?: Staff[];
  onClose: () => void;
  onReturn: (
    items: { itemId: string; quantity: number }[],
    note: string,
    requestId: string,
    reviewerId?: string,
  ) => Promise<void>;
}) {
  const [counts, setCounts] = useState<Record<string, number>>({}),
    [note, setNote] = useState(''),
    [returns, setReturns] = useState<any[]>([]),
    [reviewerId, setReviewerId] = useState('');
  const request = useRef(crypto.randomUUID());
  useEffect(() => {
    if (reviewers) return;
    void call<any[]>('returns.list').then((all) =>
      setReturns(all.filter((r) => loan.items.some((i) => i.id === r.itemId))),
    );
  }, [loan.id, reviewers]);
  const selected = loan.items
    .filter((i) => (counts[i.id] ?? 0) > 0)
    .map((i) => ({ itemId: i.id, quantity: counts[i.id] }));
  return (
    <Modal title={loan.outstanding ? '辦理工具歸還' : '借還明細'} onClose={onClose} wide>
      <div className="binding-student">
        <span className="avatar">{loan.memberName.slice(0, 1)}</span>
        <div>
          <strong>{loan.memberName}</strong>
          <p>
            {loan.studentNo} · 借出 {formatDate(loan.borrowedAt)} · {loan.staffName}
          </p>
        </div>
      </div>
      {loan.note && <p className="muted">{loan.note}</p>}
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>工具</th>
              <th>借用</th>
              <th>已還</th>
              <th>本次歸還</th>
            </tr>
          </thead>
          <tbody>
            {loan.items.map((i) => (
              <tr key={i.id}>
                <td>{i.toolName}</td>
                <td>{i.quantity}</td>
                <td>{i.returned}</td>
                <td>
                  {i.quantity > i.returned ? (
                    <input
                      aria-label={`${i.toolName}本次歸還數量`}
                      type="number"
                      min={0}
                      max={i.quantity - i.returned}
                      value={counts[i.id] ?? 0}
                      onChange={(e) => setCounts({ ...counts, [i.id]: Number(e.target.value) })}
                    />
                  ) : (
                    <Badge>已還清</Badge>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!!loan.outstanding && (
        <>
          <button
            className="text-button"
            onClick={() =>
              setCounts(Object.fromEntries(loan.items.map((i) => [i.id, i.quantity - i.returned])))
            }
          >
            全部歸還
          </button>
          <Field label="歸還備註（選填）">
            <textarea maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </>
      )}
      {returns.length > 0 && (
        <div className="return-history">
          <h3>歸還紀錄</h3>
          {returns.map((r) => (
            <div key={r.id}>
              <strong>
                {r.toolName} × {r.quantity}
              </strong>
              <small>
                {formatDate(r.returnedAt)} · {r.staffName}
              </small>
              {r.note && <small>{r.note}</small>}
            </div>
          ))}
        </div>
      )}
      <div className="modal-actions">
        <button onClick={onClose}>{loan.outstanding ? '取消' : '關閉'}</button>
        {reviewers && !!loan.outstanding && (
          <label>
            審核助教
            <select
              aria-label="歸還審核助教"
              value={reviewerId}
              onChange={(e) => setReviewerId(e.target.value)}
            >
              <option value="">請助教核對後選擇姓名</option>
              {reviewers
                .filter((s) => s.enabled)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
          </label>
        )}
        {!!loan.outstanding && (
          <button
            className="primary"
            disabled={
              busy ||
              (!!reviewers && !reviewerId) ||
              !selected.length ||
              selected.some((i) => !Number.isSafeInteger(i.quantity) || i.quantity < 1)
            }
            onClick={() => void onReturn(selected, note, request.current, reviewerId)}
          >
            確認歸還 {selected.reduce((s, i) => s + i.quantity, 0)} 件
          </button>
        )}
      </div>
    </Modal>
  );
}

type Execute = <T>(fn: () => Promise<T>, message?: string) => Promise<{ value: T } | undefined>;
function SettingsPage({
  onBindStaff,
  data,
  admin,
  busy,
  execute,
  notify,
}: {
  onBindStaff: (staff: Staff) => void;
  data: Snapshot;
  admin: boolean;
  busy: boolean;
  execute: Execute;
  notify: (message: string, error?: boolean) => void;
}) {
  const [tab, setTab] = useState('appearance'),
    [title, setTitle] = useState(data.settings.title),
    [announcement, setAnnouncement] = useState(data.settings.announcement),
    [showSuccessJokes, setShowSuccessJokes] = useState(data.settings.showSuccessJokes === 'true'),
    [successJokes, setSuccessJokes] = useState<string[]>(
      JSON.parse(data.settings.successJokes || '[]'),
    ),
    [scale, setScale] = useState(data.settings.textScale),
    [tiles, setTiles] = useState<Tile[]>(data.tiles),
    [tileEdit, setTileEdit] = useState<Tile | null>(null),
    [staffEdit, setStaffEdit] = useState<Partial<Staff> | null>(null),
    [ports, setPorts] = useState<{ path: string; manufacturer?: string }[]>([]),
    [readerPort, setReaderPort] = useState(data.settings.readerPort),
    [baud, setBaud] = useState(data.settings.readerBaud),
    [audit, setAudit] = useState<any[]>([]),
    [legacy, setLegacy] = useState<{ members: number; loans: number; fingerprint: string } | null>(
      null,
    ),
    [report, setReport] = useState<any>(null);
  useEffect(() => {
    if (tab === 'reader')
      void call<typeof ports>('reader.ports')
        .then(setPorts)
        .catch((e) => notify(e.message, true));
    if (tab === 'audit' && admin)
      void call<any[]>('audit')
        .then(setAudit)
        .catch((e) => notify(e.message, true));
  }, [tab]);
  function moveTile(index: number, direction: number) {
    const next = [...tiles],
      target = index + direction;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setTiles(next);
  }
  const tabs = [
    ['appearance', '首頁與圖塊'],
    ['reader', '讀卡機'],
    ['staff', '助教帳號'],
    ['data', '資料與備份'],
    ['audit', '操作紀錄'],
  ];
  if (!admin)
    return (
      <section className="panel">
        <div className="section-heading">
          <h2>讀卡機狀態</h2>
          <Badge tone={data.reader.connected ? 'mint' : 'gray'}>
            {data.reader.connected ? '已連接' : '未連接'}
          </Badge>
        </div>
        <p>{data.reader.message}</p>
        <p className="muted">首頁、工具、帳號與備份設定由管理員調整。</p>
      </section>
    );
  return (
    <>
      <div className="settings-tabs">
        {tabs.map(([key, label]) => (
          <button key={key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'appearance' && (
        <>
          <section className="panel settings-panel">
            <div className="section-heading">
              <h2>工廠首頁</h2>
              <span>調整標題、公告與文字大小</span>
            </div>
            <div className="form-grid">
              <Field label="工廠名稱">
                <input maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} />
              </Field>
              <Field label="文字大小">
                <select value={scale} onChange={(e) => setScale(e.target.value)}>
                  {['100', '110', '125', '150'].map((s) => (
                    <option key={s} value={s}>
                      {s}%
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <Field label="首頁公告">
              <textarea
                maxLength={2000}
                value={announcement}
                onChange={(e) => setAnnouncement(e.target.value)}
              />
            </Field>
            <button
              className="primary"
              disabled={busy || !title.trim()}
              onClick={() =>
                void execute(
                  () => call('settings.save', { title, announcement, textScale: scale }),
                  '首頁設定已儲存',
                )
              }
            >
              儲存首頁設定
            </button>
          </section>
          <section
            className="panel settings-panel success-jokes-settings"
            aria-label="成功頁笑話設定"
          >
            <div className="section-heading">
              <h2>成功頁笑話</h2>
            </div>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={showSuccessJokes}
                onChange={(e) => setShowSuccessJokes(e.target.checked)}
              />
              借還成功後顯示笑話
            </label>
            <details>
              <summary>笑話內容（{successJokes.length} 則）</summary>
              {successJokes.map((joke, index) => (
                <div key={index}>
                  <Field label={`笑話 ${index + 1}`}>
                    <textarea
                      aria-label={`笑話 ${index + 1}`}
                      maxLength={2000}
                      value={joke}
                      onChange={(e) =>
                        setSuccessJokes(
                          successJokes.map((value, i) => (i === index ? e.target.value : value)),
                        )
                      }
                    />
                  </Field>
                  <button
                    onClick={() => setSuccessJokes(successJokes.filter((_, i) => i !== index))}
                    aria-label={`移除笑話 ${index + 1}`}
                  >
                    移除
                  </button>
                </div>
              ))}
              <div className="button-row">
                <button
                  disabled={busy || successJokes.length >= 100}
                  onClick={() => setSuccessJokes([...successJokes, ''])}
                >
                  新增笑話
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    void execute(async () => {
                      const jokes = await call<string[]>('settings.legacyJokes');
                      if (!jokes.length) {
                        notify('尚無已移轉的笑話');
                        return;
                      }
                      setSuccessJokes(jokes);
                    })
                  }
                >
                  載入舊版笑話
                </button>
              </div>
            </details>
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                void execute(
                  () =>
                    call('settings.save', {
                      showSuccessJokes: String(showSuccessJokes),
                      successJokes: successJokes.filter((joke) => joke.trim()),
                    }),
                  '笑話設定已儲存',
                )
              }
            >
              儲存笑話設定
            </button>
          </section>
          <section className="panel settings-panel">
            <div className="section-heading">
              <h2>快捷圖塊</h2>
              <button
                onClick={() =>
                  setTileEdit({
                    id: crypto.randomUUID(),
                    title: '',
                    subtitle: '',
                    kind: 'internal',
                    target: 'checkout',
                    icon: 'tool',
                    color: 'mint',
                    enabled: true,
                    order: tiles.length,
                  })
                }
              >
                <Plus size={16} /> 新增圖塊
              </button>
            </div>
            <p className="muted">
              新增功能捷徑、表單網址、本機文件或公告。調整後請按「儲存圖塊」。
            </p>
            {tiles.map((tile, i) => (
              <div className="tile-editor-row" key={tile.id}>
                <span className={`tile-mini ${tile.color}`}>
                  <Grip size={18} />
                </span>
                <div>
                  <strong>{tile.title}</strong>
                  <small>
                    {
                      (
                        {
                          internal: '系統功能',
                          url: '外部網址',
                          file: '本機文件',
                          notice: '公告',
                        } as Record<string, string>
                      )[tile.kind]
                    }{' '}
                    · {tile.enabled ? '顯示' : '隱藏'}
                  </small>
                </div>
                <button
                  aria-label={`上移${tile.title}`}
                  disabled={i === 0}
                  onClick={() => moveTile(i, -1)}
                >
                  ↑
                </button>
                <button
                  aria-label={`下移${tile.title}`}
                  disabled={i === tiles.length - 1}
                  onClick={() => moveTile(i, 1)}
                >
                  ↓
                </button>
                <button aria-label={`編輯圖塊${tile.title}`} onClick={() => setTileEdit(tile)}>
                  <Pencil size={15} />
                </button>
                <button
                  aria-label={`移除圖塊${tile.title}`}
                  onClick={() => setTiles(tiles.filter((t) => t.id !== tile.id))}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                void execute(
                  () => call('settings.save', { tiles: tiles.map((t, i) => ({ ...t, order: i })) }),
                  '圖塊已儲存',
                )
              }
            >
              儲存圖塊
            </button>
          </section>
        </>
      )}
      {tab === 'reader' && (
        <section className="panel settings-panel">
          <div className="section-heading">
            <h2>Arduino NFC 讀卡機</h2>
            <Badge tone={data.reader.ready ? 'mint' : 'gray'}>
              {data.reader.ready ? '就緒' : '等待連接'}
            </Badge>
          </div>
          <div className="reader-detail">
            <Radio size={32} />
            <div>
              <strong>{data.reader.message}</strong>
              <p>
                {data.reader.port || '尚未選定序列埠'} · {data.reader.baudRate} baud
              </p>
            </div>
          </div>
          <div className="form-grid">
            <Field label="序列埠">
              <select value={readerPort} onChange={(e) => setReaderPort(e.target.value)}>
                <option value="">自動偵測（CH340）</option>
                {readerPort && !ports.some((p) => p.path === readerPort) && (
                  <option>{readerPort}</option>
                )}
                {ports.map((p) => (
                  <option key={p.path} value={p.path}>
                    {p.path} {p.manufacturer ?? ''}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="傳輸速率">
              <select value={baud} onChange={(e) => setBaud(e.target.value)}>
                {['9600', '19200', '38400', '57600', '115200'].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </Field>
          </div>
          <div className="button-row">
            <button
              disabled={busy}
              onClick={() => void execute(async () => setPorts(await call('reader.ports')))}
            >
              <RefreshCw size={15} /> 重新掃描
            </button>
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                void execute(
                  () => call('settings.save', { readerPort, readerBaud: baud }),
                  '讀卡設定已儲存，正在連接',
                )
              }
            >
              儲存並連接
            </button>
            <button
              disabled={busy}
              onClick={() => void execute(() => call('reader.reconnect'), '已要求重新連接')}
            >
              重新連接
            </button>
          </div>
          <p className="muted">
            相容目前韌體：9600 baud、十六進位 UID。請關閉舊版 NFC Keyboard 與 Arduino
            序列監控，讓新版獨占讀卡機。
          </p>
        </section>
      )}
      {tab === 'staff' && (
        <section className="panel settings-panel">
          <div className="section-heading">
            <h2>助教與管理員</h2>
            <button
              className="primary"
              onClick={() => setStaffEdit({ role: 'assistant', enabled: 1 })}
            >
              <Plus size={16} /> 新增帳號
            </button>
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>名稱</th>
                  <th>角色</th>
                  <th>狀態</th>
                  <th>助教卡</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {data.staff.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <strong>{s.name}</strong>
                    </td>
                    <td>{s.role === 'admin' ? '管理員' : '助教'}</td>
                    <td>
                      <Badge tone={s.enabled ? 'mint' : 'gray'}>
                        {s.enabled ? '啟用' : '停用'}
                      </Badge>
                    </td>
                    <td>
                      {s.cards?.map((uid) => (
                        <div key={uid}>
                          <code>{uid}</code>
                          <button
                            aria-label={`停用${s.name}助教卡${uid}`}
                            disabled={busy}
                            onClick={() =>
                              void execute(() => call('staff.card.revoke', { uid }), '助教卡已停用')
                            }
                          >
                            停用
                          </button>
                        </div>
                      ))}
                    </td>
                    <td>
                      <button aria-label={`編輯帳號${s.name}`} onClick={() => setStaffEdit(s)}>
                        <Pencil size={15} /> 編輯
                      </button>
                      <button
                        disabled={busy || !s.enabled}
                        onClick={() => onBindStaff(s)}
                        aria-label={`綁定${s.name}助教卡`}
                      >
                        綁定助教卡
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {tab === 'data' && (
        <>
          <section className="panel settings-panel">
            <div className="section-heading">
              <h2>備份與還原</h2>
              <ShieldCheck size={20} />
            </div>
            <p>備份包含學生、卡片綁定、借還紀錄、工具、助教與首頁設定。</p>
            <div className="button-row">
              <button
                className="primary"
                disabled={busy}
                onClick={() =>
                  void execute(async () => {
                    if (await call('backup')) notify('完整備份已儲存');
                  })
                }
              >
                <Download size={16} /> 建立完整備份
              </button>
              <button
                disabled={busy}
                onClick={() =>
                  void execute(async () => {
                    if (await call('archive')) notify('資料庫與 CSV 已封存');
                  })
                }
              >
                <Download size={16} /> 封存資料庫與 CSV
              </button>
              <button
                disabled={busy}
                onClick={() =>
                  void execute(async () => {
                    if (await call('restore')) notify('備份已還原，請重新登入');
                  })
                }
              >
                <History size={16} /> 從備份還原
              </button>
            </div>
            <div className="data-path">
              <small>本機資料位置</small>
              <code>{data.dataPath}</code>
            </div>
          </section>
          <section className="panel settings-panel">
            <h2>舊版資料移轉</h2>
            <p>
              讀取舊版 Tools.db，保留原始歷史資料。舊卡號須以實卡重新驗證；工具庫存須盤點後啟用。
            </p>
            <button
              disabled={busy}
              onClick={() =>
                void execute(async () => {
                  setLegacy(await call('legacy.preview'));
                  setReport(null);
                })
              }
            >
              <FileText size={16} /> 選擇舊版資料庫
            </button>
            <button
              disabled={busy}
              onClick={() =>
                void execute(async () => {
                  if (await call('export', { kind: 'legacy' })) notify('舊資料原文已匯出');
                })
              }
            >
              匯出舊資料原文
            </button>
            {legacy && (
              <div className="import-preview">
                <strong>
                  找到 {legacy.members} 位成員、{legacy.loans} 筆借還紀錄
                </strong>
                <p>移轉前會先備份目前資料；舊助教密碼不會移轉。</p>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() =>
                    void execute(async () => {
                      const result = await call('legacy.import');
                      setReport(result);
                      setLegacy(null);
                    }, '舊版資料移轉完成')
                  }
                >
                  確認移轉
                </button>
              </div>
            )}
            {report && (
              <div className="import-preview">
                <strong>
                  新增 {report.membersAdded} 位成員、{report.loansAdded} 筆紀錄、{report.toolsAdded}{' '}
                  種工具
                </strong>
                {report.warnings.map((w: string, i: number) => (
                  <p key={i}>{w}</p>
                ))}
              </div>
            )}
          </section>
        </>
      )}
      {tab === 'audit' && (
        <section className="panel settings-panel">
          <div className="section-heading">
            <h2>最近 500 筆操作紀錄</h2>
            <button onClick={() => void execute(async () => setAudit(await call('audit')))}>
              <RefreshCw size={15} /> 重新整理
            </button>
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>時間</th>
                  <th>操作人員</th>
                  <th>操作</th>
                  <th>內容</th>
                </tr>
              </thead>
              <tbody>
                {audit.map((r, i) => (
                  <tr key={i}>
                    <td className="nowrap">{formatDate(r.at)}</td>
                    <td>{data.staff.find((s) => s.id === r.actor)?.name ?? r.actor}</td>
                    <td>{r.action}</td>
                    <td>
                      <code className="audit-detail">{r.detail}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {tileEdit && (
        <TileForm
          tile={tileEdit}
          onClose={() => setTileEdit(null)}
          onSave={(tile) => {
            setTiles((old) =>
              old.some((t) => t.id === tile.id)
                ? old.map((t) => (t.id === tile.id ? tile : t))
                : [...old, tile],
            );
            setTileEdit(null);
          }}
          notify={notify}
        />
      )}
      {staffEdit && (
        <StaffForm
          staff={staffEdit}
          busy={busy}
          onClose={() => setStaffEdit(null)}
          onSave={async (input) => {
            if (await execute(() => call('staff.save', input), '帳號已儲存')) setStaffEdit(null);
          }}
        />
      )}
    </>
  );
}
function TileForm({
  tile,
  onClose,
  onSave,
  notify,
}: {
  tile: Tile;
  onClose: () => void;
  onSave: (tile: Tile) => void;
  notify: (message: string, error?: boolean) => void;
}) {
  const [form, setForm] = useState(tile);
  return (
    <Modal title="編輯快捷圖塊" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave(form);
        }}
      >
        <Field label="圖塊標題">
          <input
            autoFocus
            required
            maxLength={50}
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
          />
        </Field>
        <Field label={form.kind === 'notice' ? '公告內容' : '說明文字'}>
          <textarea
            maxLength={500}
            value={form.subtitle}
            onChange={(e) => setForm({ ...form, subtitle: e.target.value })}
          />
        </Field>
        <div className="form-grid">
          <Field label="動作類型">
            <select
              value={form.kind}
              onChange={(e) =>
                setForm({
                  ...form,
                  kind: e.target.value as Tile['kind'],
                  target: e.target.value === 'internal' ? 'checkout' : '',
                })
              }
            >
              <option value="internal">開啟系統功能</option>
              <option value="url">開啟網址／線上表單</option>
              <option value="file">開啟本機文件</option>
              <option value="notice">顯示公告</option>
            </select>
          </Field>
          <Field label="圖塊色彩">
            <select
              value={form.color}
              onChange={(e) => setForm({ ...form, color: e.target.value })}
            >
              <option value="mint">薄荷綠</option>
              <option value="blue">霧藍</option>
              <option value="violet">紫藤</option>
              <option value="amber">暖杏</option>
            </select>
          </Field>
        </div>
        {form.kind === 'internal' && (
          <Field label="系統功能">
            <select
              value={form.target}
              onChange={(e) => setForm({ ...form, target: e.target.value })}
            >
              {navigation.map((n) => (
                <option key={n.page} value={n.page}>
                  {n.label}
                </option>
              ))}
            </select>
          </Field>
        )}
        {form.kind === 'url' && (
          <Field label="網址" hint="外部網站需要網路，將在系統瀏覽器開啟。">
            <input
              type="url"
              required
              value={form.target}
              onChange={(e) => setForm({ ...form, target: e.target.value })}
              placeholder="https://…"
            />
          </Field>
        )}
        {form.kind === 'file' && (
          <Field label="本機文件路徑">
            <div className="input-with-button">
              <input
                required
                value={form.target}
                onChange={(e) => setForm({ ...form, target: e.target.value })}
              />
              <button
                type="button"
                onClick={() =>
                  void call<string | null>('file.choose')
                    .then((path) => {
                      if (path) setForm({ ...form, target: path });
                    })
                    .catch((e) => notify(e.message, true))
                }
              >
                瀏覽
              </button>
            </div>
          </Field>
        )}
        <label className="checkbox">
          <input
            type="checkbox"
            checked={form.enabled}
            onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
          />{' '}
          顯示在首頁
        </label>
        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            取消
          </button>
          <button className="primary">套用圖塊</button>
        </div>
      </form>
    </Modal>
  );
}
function StaffForm({
  staff,
  busy,
  onClose,
  onSave,
}: {
  staff: Partial<Staff>;
  busy: boolean;
  onClose: () => void;
  onSave: (input: unknown) => Promise<void>;
}) {
  const [form, setForm] = useState({
    id: staff.id,
    name: staff.name ?? '',
    password: '',
    role: staff.role ?? 'assistant',
    enabled: staff.enabled !== 0,
  });
  return (
    <Modal title={staff.id ? '編輯助教帳號' : '新增助教帳號'} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void onSave(form);
        }}
      >
        <Field label="帳號名稱">
          <input
            autoFocus
            required
            maxLength={50}
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </Field>
        <Field label={staff.id ? '新密碼（留空保留原密碼）' : '密碼'}>
          <input
            type="password"
            autoComplete="new-password"
            required={!staff.id}
            minLength={8}
            maxLength={128}
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
        </Field>
        <Field label="角色">
          <select
            value={form.role}
            onChange={(e) => setForm({ ...form, role: e.target.value as Staff['role'] })}
          >
            <option value="assistant">助教：借還、學生與卡片管理</option>
            <option value="admin">管理員：全部功能</option>
          </select>
        </Field>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={form.enabled}
            onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
          />{' '}
          啟用帳號
        </label>
        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            取消
          </button>
          <button className="primary" disabled={busy}>
            儲存帳號
          </button>
        </div>
      </form>
    </Modal>
  );
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
