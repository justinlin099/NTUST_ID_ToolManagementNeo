import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowLeft,
  ArrowRight,
  Check,
  Settings,
  Wrench,
  X,
  ExternalLink,
  History,
  Search,
} from 'lucide-react';
import type { Member, Snapshot, Tile } from '../shared/types';
import './student.css';

type Step =
  | 'home'
  | 'identify'
  | 'action'
  | 'register'
  | 'link'
  | 'tools'
  | 'returns'
  | 'history'
  | 'review'
  | 'success'
  | 'notice';
type Review = 'checkout' | 'returns' | 'register' | 'link';
type Line = { id: string; name: string; quantity: number; toolId?: string; maximum: number };
const call = <T,>(action: string, payload?: unknown) => window.neo.call<T>(action, payload);

export function StudentApp({
  data,
  refresh,
  onManage,
}: {
  data: Snapshot;
  refresh: () => Promise<Snapshot>;
  onManage: (target?: 'history') => void;
}) {
  const [step, setStep] = useState<Step>('home');
  const [student, setStudent] = useState<Member | null>(null);
  const [studentNo, setStudentNo] = useState(''),
    [name, setName] = useState(''),
    [phone, setPhone] = useState('');
  const [pending, setPending] = useState<{ uid: string; token: string } | null>(null),
    [bindCard, setBindCard] = useState(false);
  const [review, setReview] = useState<Review>('checkout'),
    [reviewer, setReviewer] = useState('');
  const [reviewId, setReviewId] = useState(''),
    [password, setPassword] = useState(''),
    [approvalMode, setApprovalMode] = useState<'card' | 'account'>('card'),
    [cardApproval, setCardApproval] = useState<{ name: string; token: string } | null>(null);
  const [cart, setCart] = useState<Line[]>([]),
    [counts, setCounts] = useState<Record<string, number>>({});
  const [toolName, setToolName] = useState(''),
    [quantity, setQuantity] = useState(1);
  const [toolSuggestions, setToolSuggestions] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [notice, setNotice] = useState<Tile | null>(null),
    [success, setSuccess] = useState<'checkout' | 'returns'>('checkout'),
    [successJoke, setSuccessJoke] = useState('');
  const busyRef = useRef(false),
    request = useRef('');
  const tools = data.tools.filter((t) => t.enabled);
  const openItems = data.loans
    .filter((l) => l.memberId === student?.id)
    .flatMap((l) =>
      l.items
        .filter((i) => i.quantity > i.returned)
        .map((i) => ({ ...i, borrowedAt: l.borrowedAt })),
    );
  const history = data.loans
    .filter((loan) => loan.memberId === student?.id)
    .flatMap((loan) => loan.items.map((item) => ({ ...item, borrowedAt: loan.borrowedAt })));
  const date = (value: string) =>
    new Date(value).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false });

  async function run<T>(operation: () => Promise<T>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      return { value: await operation() };
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失敗，請重試');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function leave() {
    await call('kiosk.reset');
    await refresh();
    setStudent(null);
    setStudentNo('');
    setName('');
    setPhone('');
    setPending(null);
    setBindCard(false);
    setCart([]);
    setCounts({});
    setReviewer('');
    setPassword('');
    setCardApproval(null);
    setReviewId('');
    setToolName('');
    setQuantity(1);
    setSuccessJoke('');
    setError('');
    setStep('home');
  }
  function move(next: Step) {
    setError('');
    setStep(next);
  }
  async function identify(value = studentNo, uid?: string) {
    const result = await run(async () => {
      try {
        const state = await call<Snapshot>('kiosk.identify', uid ? { uid } : { studentNo: value });
        await refresh();
        setStudent(state.members[0] ?? null);
        setStudentNo(state.members[0]?.studentNo ?? value);
        setReviewer('');
        setStep(pending && !uid ? 'link' : 'action');
      } catch (e) {
        if (e instanceof Error && e.message.includes('找不到學生')) {
          setStudent(null);
          setStudentNo(value.trim().toUpperCase());
          setName('');
          setPhone('');
          setBindCard(false);
          setStep('register');
        } else throw e;
      }
    });
    return !!result;
  }
  useEffect(
    () =>
      window.neo.onScan((event) => {
        if (Date.now() - Date.parse(event.at) > 5000 || busyRef.current) return;
        if (event.loginProof) return;
        if (event.reviewer) {
          if (step === 'review' && event.reviewer.token && event.reviewer.reviewId === reviewId) {
            setCardApproval({ name: event.reviewer.name, token: event.reviewer.token });
            setApprovalMode('card');
            setError('');
          } else setError('請先完成借還清單，再刷助教卡確認');
          return;
        }
        if (['review', 'register', 'link'].includes(step)) {
          setError('讀到了另一張卡片。請返回學號步驟，重新核對卡片與學生。');
          return;
        }
        if (cart.length) {
          setError('請先完成或清空目前的借用清單，再刷另一張卡。');
          return;
        }
        if (!event.member) {
          setPending({ uid: event.uid, token: event.bindingToken ?? '' });
          setStudent(null);
          setStudentNo('');
          setBindCard(false);
          move('identify');
        } else {
          setPending(null);
          void identify('', event.uid);
        }
      }),
    [step, cart.length, pending, reviewId],
  );
  useEffect(() => {
    if (step === 'home') return;
    let timer: ReturnType<typeof setTimeout>;
    const restart = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void run(leave), 120000);
    };
    restart();
    window.addEventListener('pointerdown', restart);
    window.addEventListener('keydown', restart);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', restart);
      window.removeEventListener('keydown', restart);
    };
  }, [step]);
  function addTool() {
    const label = toolName.trim();
    if (!label || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 99999) {
      setError('請填工具名稱及正確數量');
      return;
    }
    const tool = tools.find((t) => t.name.toLocaleLowerCase() === label.toLocaleLowerCase());
    const existing = cart.find((l) =>
      tool
        ? l.toolId === tool.id
        : !l.toolId && l.name.toLocaleLowerCase() === label.toLocaleLowerCase(),
    );
    if (tool && (existing?.quantity ?? 0) + quantity > tool.available) {
      setError(`${tool.name} 可借數量不足`);
      return;
    }
    setCart((old) =>
      existing
        ? old.map((l) => (l.id === existing.id ? { ...l, quantity: l.quantity + quantity } : l))
        : [
            ...old,
            {
              id: crypto.randomUUID(),
              name: tool?.name ?? label,
              quantity,
              toolId: tool?.id,
              maximum: tool?.available ?? 99999,
            },
          ],
    );
    setToolName('');
    setQuantity(1);
    setError('');
  }
  function draftFor(kind: Review): Record<string, unknown> {
    if (kind === 'register')
      return {
        studentNo,
        name,
        phone,
        bindPendingCard: bindCard,
        ...(pending ? { scanToken: pending.token } : {}),
      };
    if (kind === 'link') return { scanToken: pending?.token };
    if (kind === 'checkout')
      return {
        items: cart
          .filter((l) => l.toolId)
          .map((l) => ({ toolId: l.toolId, quantity: l.quantity })),
        manualItems: cart
          .filter((l) => !l.toolId)
          .map((l) => ({ name: l.name, quantity: l.quantity })),
        requestId: request.current,
      };
    return {
      items: openItems
        .filter((i) => counts[i.id] > 0)
        .map((i) => ({ itemId: i.id, quantity: counts[i.id] })),
      requestId: request.current,
    };
  }
  async function reviewStep(kind: Review) {
    request.current = crypto.randomUUID();
    await run(async () => {
      const id = await call<string>('kiosk.review.begin', {
        operation: kind === 'returns' ? 'return' : kind === 'link' ? 'card.bind' : kind,
        draft: draftFor(kind),
      });
      setReview(kind);
      setReviewId(id);
      setReviewer('');
      setPassword('');
      setCardApproval(null);
      setApprovalMode('card');
      move('review');
    });
  }
  async function confirm() {
    if (approvalMode === 'account' ? !reviewer.trim() || !password : !cardApproval) return;
    await run(async () => {
      const operation = review === 'returns' ? 'return' : review === 'link' ? 'card.bind' : review;
      const result = await call<Snapshot>('kiosk.' + operation, {
        ...draftFor(review),
        reviewId,
        approval:
          approvalMode === 'account'
            ? { kind: 'account', name: reviewer, password }
            : { kind: 'card', token: cardApproval!.token },
      });
      setPassword('');
      setCardApproval(null);
      const updated = await refresh();
      if (review === 'register') {
        setStudent(result.members[0] ?? null);
        setPending(null);
        setStep('action');
      } else if (review === 'link') {
        setPending(null);
        setStep('action');
      } else {
        const jokes: string[] = JSON.parse(updated.settings.successJokes || '[]');
        setSuccessJoke(
          updated.settings.showSuccessJokes === 'true' && jokes.length
            ? jokes[Math.floor(Math.random() * jokes.length)]
            : '',
        );
        setSuccess(review);
        setCart([]);
        setCounts({});
        setStep('success');
      }
      setReviewer('');
    });
  }
  async function continueAsStudent(next: 'tools' | 'returns') {
    await run(async () => {
      const state = await call<Snapshot>('kiosk.identify', { studentNo: student?.studentNo });
      await refresh();
      setStudent(state.members[0] ?? null);
      setStep(next);
    });
  }
  const returnLines = openItems
    .filter((i) => counts[i.id] > 0)
    .map((i) => ({ id: i.id, name: i.toolName, quantity: counts[i.id] }));
  function back() {
    setPassword('');
    setCardApproval(null);
    if (step === 'identify') void run(leave);
    else if (step === 'action' || step === 'register' || step === 'link') {
      setCart([]);
      setCounts({});
      move('identify');
    } else if (step === 'tools' || step === 'returns' || step === 'history') move('action');
    else if (step === 'review')
      move(
        review === 'checkout'
          ? 'tools'
          : review === 'returns'
            ? 'returns'
            : review === 'register'
              ? 'register'
              : 'link',
      );
    else move('home');
  }
  async function openTile(tile: Tile) {
    if (tile.kind === 'notice') {
      setNotice(tile);
      move('notice');
    } else if (tile.kind === 'internal') {
      move('identify');
    } else await run(() => call('tile.open', { id: tile.id }));
  }
  const extraTiles = data.tiles
    .filter(
      (t) =>
        t.enabled && !(t.kind === 'internal' && ['home', 'checkout', 'returns'].includes(t.target)),
    )
    .sort((a, b) => a.order - b.order);
  const heading: Record<Step, string> = {
    home: '',
    identify: '學號',
    action: '借還工具',
    register: '新增學生',
    link: '綁定學生證',
    tools: '工具借用',
    returns: '工具歸還',
    history: '查紀錄',
    review:
      review === 'register'
        ? '確認學生資料'
        : review === 'link'
          ? '確認學生證綁定'
          : review === 'checkout'
            ? '確認工具借用'
            : '確認工具歸還',
    success: success === 'checkout' ? '借用成功' : '歸還成功',
    notice: notice?.title ?? '',
  };
  const next = (label: string, action: () => void, disabled = false) => (
    <button className="student-next" disabled={busy || disabled} onClick={action}>
      {label}
    </button>
  );
  const person = student && (
    <div className="student-person">
      <strong>{student.name}</strong>
      <span>{student.studentNo}</span>
    </div>
  );
  const lines = (values: { id: string; name: string; quantity: number }[]) =>
    values.map((l) => (
      <div className="student-line" key={l.id}>
        <span>{l.name}</span>
        <strong>× {l.quantity}</strong>
      </div>
    ));
  return (
    <div className={`student-app student-step-${step}`} aria-busy={busy}>
      <header className="student-header">
        {step !== 'home' && step !== 'success' ? (
          <button className="student-back" onClick={back} disabled={busy}>
            <ArrowLeft /> 返回
          </button>
        ) : (
          <span />
        )}
        <div className="student-brand">
          <Wrench strokeWidth={1.7} />
          <span>
            {data.settings.title}
            <small>工具管理</small>
          </span>
        </div>
      </header>
      <main key={step} className="student-content">
        {heading[step] && <h1>{heading[step]}</h1>}
        {error && (
          <p className="student-error" role="alert">
            {error}
          </p>
        )}
        {step === 'home' && (
          <>
            <div className="student-home-tiles">
              <button
                className="student-main-tile"
                aria-label="工具借還"
                onClick={() => move('identify')}
              >
                <Wrench className="student-tile-icon" strokeWidth={1.6} />
                <span className="student-tile-copy">
                  <strong>工具借還</strong>
                  <small>輸入學號或刷學生證</small>
                </span>
                <ArrowRight className="student-tile-arrow" strokeWidth={1.6} />
              </button>
              {!!extraTiles.length && (
                <div className="student-extra-tiles">
                  {extraTiles.map((t) => (
                    <button key={t.id} onClick={() => void openTile(t)}>
                      <span>{t.title}</span>
                      <ExternalLink strokeWidth={1.6} />
                    </button>
                  ))}
                </div>
              )}
            </div>
            {data.settings.announcement && (
              <p className="student-announcement">{data.settings.announcement}</p>
            )}
          </>
        )}
        {step === 'identify' && (
          <section className="student-single">
            <p>
              {pending
                ? '這張學生證尚未綁定，請輸入學號查詢或建立資料。'
                : '請刷學生證，或輸入含 B／M 的完整學號。'}
            </p>
            {pending && <small>剛刷的卡片：{pending.uid}</small>}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void identify();
              }}
            >
              <input
                autoFocus
                aria-label="完整學號"
                maxLength={40}
                value={studentNo}
                onChange={(e) => setStudentNo(e.target.value)}
              />
              <button className="student-next" disabled={busy || !studentNo.trim()}>
                下一步
              </button>
            </form>
          </section>
        )}
        {step === 'action' && (
          <>
            {person}
            <div className="student-choice">
              <button disabled={!student?.enabled} onClick={() => move('tools')}>
                <span>借工具</span>
                <ArrowDown strokeWidth={1.6} />
              </button>
              <button onClick={() => move('returns')}>
                <span>還工具</span>
                <ArrowUp strokeWidth={1.6} />
              </button>
              <button onClick={() => move('history')}>
                <span>查紀錄</span>
                <History strokeWidth={1.6} />
              </button>
            </div>
            {!student?.enabled && <p>這位學生已停用，仍可歸還既有工具。</p>}
          </>
        )}
        {step === 'history' && (
          <>
            {person}
            <div className="student-history">
              <section aria-label="尚未歸還">
                <h2>尚未歸還</h2>
                {openItems.length ? (
                  openItems.map((item) => (
                    <div className="student-history-open" key={item.id}>
                      <strong>
                        {item.toolName} × {item.quantity - item.returned}
                      </strong>
                      <time dateTime={item.borrowedAt}>{date(item.borrowedAt)}</time>
                    </div>
                  ))
                ) : (
                  <p>沒有未還工具</p>
                )}
              </section>
              <section aria-label="所有借還紀錄">
                <h2>所有紀錄</h2>
                {history.length ? (
                  <table className="student-history-table">
                    <thead>
                      <tr>
                        <th scope="col">借用工具</th>
                        <th scope="col">借出時間</th>
                        <th scope="col">歸還時間</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.map((item) => (
                        <tr key={item.id}>
                          <td>
                            {item.toolName} × {item.quantity}
                          </td>
                          <td>
                            <time dateTime={item.borrowedAt}>{date(item.borrowedAt)}</time>
                          </td>
                          <td>
                            {item.returns.map((event) => (
                              <div key={event.id}>
                                <time dateTime={event.returnedAt}>{date(event.returnedAt)}</time>
                                <small>歸還 {event.quantity} 件</small>
                              </div>
                            ))}
                            {item.returned < item.quantity && (
                              <span>尚未歸還 {item.quantity - item.returned} 件</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p>沒有借還紀錄</p>
                )}
              </section>
            </div>
            <div className="student-history-actions">
              <button disabled={!student?.enabled} onClick={() => move('tools')}>
                借工具
              </button>
              <button onClick={() => move('returns')}>還工具</button>
              <button onClick={() => void run(leave)}>離開</button>
            </div>
          </>
        )}
        {step === 'register' && (
          <section className="student-single">
            <p className="student-number">{studentNo}</p>
            <label>
              姓名
              <input
                autoFocus
                maxLength={80}
                aria-label="姓名"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              電話（選填）
              <input
                maxLength={40}
                aria-label="電話（選填）"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </label>
            {pending && (
              <label className="student-check">
                <input
                  type="checkbox"
                  checked={bindCard}
                  onChange={(e) => setBindCard(e.target.checked)}
                />
                同時綁定剛刷的學生證 {pending.uid}
              </label>
            )}
            {next('交給助教確認', () => reviewStep('register'), !name.trim())}
          </section>
        )}
        {step === 'link' && (
          <section className="student-single">
            {person}
            <p>
              將學生證 <strong>{pending?.uid}</strong> 綁定到上方學號？
            </p>
            <div className="student-buttons">
              <button
                onClick={() =>
                  void run(async () => {
                    await call('kiosk.card.dismiss');
                    setPending(null);
                    move('action');
                  })
                }
              >
                暫不綁定
              </button>
              {next('是，交給助教確認', () => reviewStep('link'))}
            </div>
          </section>
        )}
        {step === 'tools' && (
          <>
            {person}
            <div className="student-tool-layout">
              <section>
                <form
                  className="student-tool-entry"
                  onSubmit={(e) => {
                    e.preventDefault();
                    addTool();
                  }}
                >
                  <label>
                    工具名稱
                    <input
                      autoFocus
                      aria-label="工具名稱"
                      maxLength={100}
                      value={toolName}
                      onFocus={() => setToolSuggestions(true)}
                      onChange={(e) => {
                        setToolName(e.target.value);
                        setToolSuggestions(true);
                      }}
                    />
                  </label>
                  <label>
                    數量
                    <input
                      aria-label="借用數量"
                      type="number"
                      min={1}
                      max={99999}
                      value={quantity}
                      onChange={(e) => setQuantity(Number(e.target.value))}
                    />
                  </label>
                  <button type="submit">新增</button>
                  {toolSuggestions && toolName.trim() && (
                    <div className="student-tool-suggestions">
                      {tools
                        .filter((t) =>
                          t.name.toLocaleLowerCase().includes(toolName.trim().toLocaleLowerCase()),
                        )
                        .slice(0, 8)
                        .map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => {
                              setToolName(t.name);
                              setToolSuggestions(false);
                            }}
                          >
                            <span>{t.name}</span>
                            <small>可借 {t.available}</small>
                          </button>
                        ))}
                    </div>
                  )}
                </form>
                <h2>貴重工具</h2>
                <div className="student-quick">
                  {tools
                    .filter((t) => t.valuable)
                    .map((t) => (
                      <button key={t.id} onClick={() => setToolName(t.name)}>
                        {t.name}
                      </button>
                    ))}
                </div>
                <h2>課程常用</h2>
                <div className="student-quick">
                  {tools
                    .filter((t) => t.quick && !t.valuable)
                    .map((t) => (
                      <button key={t.id} onClick={() => setToolName(t.name)}>
                        {t.name}
                      </button>
                    ))}
                </div>
                <details>
                  <summary>全部工具</summary>
                  <div className="student-quick">
                    {tools.map((t) => (
                      <button key={t.id} onClick={() => setToolName(t.name)}>
                        {t.name}（可借 {t.available}）
                      </button>
                    ))}
                  </div>
                </details>
              </section>
              <section className="student-cart">
                <h2>本次借用</h2>
                {!cart.length && <p>請從左側新增工具。</p>}
                {cart.map((l) => (
                  <div className="student-line" key={l.id}>
                    <span>
                      {l.name} × {l.quantity}
                    </span>
                    <button
                      aria-label={`移除${l.name}`}
                      onClick={() => setCart((old) => old.filter((v) => v.id !== l.id))}
                    >
                      <X size={20} />
                    </button>
                  </div>
                ))}
                {next('交給助教確認', () => reviewStep('checkout'), !cart.length)}
              </section>
            </div>
          </>
        )}
        {step === 'returns' && (
          <>
            {person}
            <section className="student-return-list">
              {!openItems.length ? (
                <p>這位學生沒有未還工具。</p>
              ) : (
                <>
                  {openItems.map((item, index) => (
                    <div className="student-return-line" key={item.id}>
                      <label>
                        <input
                          type="checkbox"
                          checked={(counts[item.id] ?? 0) > 0}
                          onChange={(e) =>
                            setCounts({
                              ...counts,
                              [item.id]: e.target.checked ? item.quantity - item.returned : 0,
                            })
                          }
                        />
                        <span>
                          {item.toolName}
                          <small>
                            未還 {item.quantity - item.returned} 件 ·{' '}
                            {new Date(item.borrowedAt).toLocaleString('zh-TW')}
                          </small>
                        </span>
                      </label>
                      <input
                        aria-label={`${item.toolName}本次歸還數量 ${index + 1}`}
                        type="number"
                        min={0}
                        max={item.quantity - item.returned}
                        value={counts[item.id] ?? 0}
                        onChange={(e) =>
                          setCounts({ ...counts, [item.id]: Number(e.target.value) })
                        }
                      />
                    </div>
                  ))}
                  <button
                    className="student-text-button"
                    onClick={() =>
                      setCounts(
                        Object.fromEntries(openItems.map((i) => [i.id, i.quantity - i.returned])),
                      )
                    }
                  >
                    全部歸還
                  </button>
                  {next(
                    '交給助教確認',
                    () => reviewStep('returns'),
                    !returnLines.length ||
                      returnLines.some(
                        (l) =>
                          !Number.isSafeInteger(l.quantity) ||
                          l.quantity < 1 ||
                          l.quantity >
                            openItems.find((i) => i.id === l.id)!.quantity -
                              openItems.find((i) => i.id === l.id)!.returned,
                      ),
                  )}
                </>
              )}
            </section>
          </>
        )}
        {step === 'review' && (
          <section className="student-single student-review">
            {review === 'register' ? (
              <div className="student-person">
                <strong>{name}</strong>
                <span>{studentNo}</span>
                {phone && <span>{phone}</span>}
              </div>
            ) : (
              person
            )}
            {review === 'checkout' && lines(cart)}
            {review === 'returns' && lines(returnLines)}
            {(review === 'link' || (review === 'register' && bindCard)) && (
              <p>綁定學生證：{pending?.uid}</p>
            )}
            <div className="student-approval-method" role="group" aria-label="助教確認方式">
              <button
                className={approvalMode === 'card' ? 'selected' : ''}
                onClick={() => {
                  setApprovalMode('card');
                  setPassword('');
                }}
              >
                刷助教卡
              </button>
              <button
                className={approvalMode === 'account' ? 'selected' : ''}
                onClick={() => setApprovalMode('account')}
              >
                助教帳號
              </button>
            </div>
            {approvalMode === 'card' ? (
              <p className="student-card-prompt">
                {cardApproval ? `已讀取助教卡：${cardApproval.name}` : '請刷助教卡'}
              </p>
            ) : (
              <div className="student-account-fields">
                <label>
                  助教帳號
                  <input
                    aria-label="助教帳號"
                    autoComplete="off"
                    value={reviewer}
                    onChange={(e) => setReviewer(e.target.value)}
                  />
                </label>
                <label>
                  助教密碼
                  <input
                    aria-label="助教密碼"
                    type="password"
                    autoComplete="off"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </label>
              </div>
            )}
            {next(
              review === 'checkout'
                ? '確認借用'
                : review === 'returns'
                  ? '確認歸還'
                  : review === 'register'
                    ? '確認建立'
                    : '確認綁定',
              () => void confirm(),
              approvalMode === 'card' ? !cardApproval : !reviewer.trim() || !password,
            )}
          </section>
        )}
        {step === 'success' && (
          <section className="student-success">
            <Check strokeWidth={1} />
            <div className="student-buttons">
              <button
                onClick={() => void continueAsStudent(success === 'checkout' ? 'returns' : 'tools')}
              >
                {success === 'checkout' ? '還工具' : '借工具'}
              </button>
              {next('離開', () => void run(leave))}
            </div>
            {successJoke && <p className="student-success-joke">{successJoke}</p>}
          </section>
        )}
        {step === 'notice' && (
          <section className="student-single">
            <p className="student-notice">{notice?.subtitle}</p>
            {next('返回首頁', () => move('home'))}
          </section>
        )}
      </main>
      <footer className="student-footer">
        <div className="student-footer-actions">
          <button
            aria-label="管理登入"
            onClick={() =>
              void run(async () => {
                await leave();
                onManage();
              })
            }
          >
            <Settings strokeWidth={1} />
            {step === 'home' && <span>管理</span>}
          </button>
          <button
            onClick={() =>
              void run(async () => {
                await leave();
                onManage('history');
              })
            }
          >
            <Search strokeWidth={1} />
            <span>搜尋工具</span>
          </button>
        </div>
        <span className="student-reader-status" data-ready={data.reader.ready}>
          {data.reader.simulated ? '模擬讀卡機：' : ''}
          {data.reader.ready ? '讀卡機就緒' : '讀卡機未連接'}
        </span>
      </footer>
    </div>
  );
}
