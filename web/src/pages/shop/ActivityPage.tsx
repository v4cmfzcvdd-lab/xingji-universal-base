import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import {
  ChevronLeft, Copy, Share2, RefreshCw, CheckCircle2, Clock3, Users, Gift, Sparkles,
  ArrowRight, Info, Trophy as TrophyIcon,
} from 'lucide-react';
import { api, assetUrl, guestToken } from '../../lib/api';
import { useFetch } from '../../lib/hooks';
import { useAuth } from '../../lib/auth';
import { toast, copyText } from '../../lib/toast';
import { fmtDateTime } from '../../lib/format';
import type { ActivityView, DrawResult, JoinResponse, Prize } from '../../lib/types';
import { ErrorBlock, LoadingBlock, PrizeResultModal, Spinner } from '../../components/ui';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function venueStyle(activity?: ActivityView | null): CSSProperties {
  const theme = activity?.theme || { primary: '#FF6B4A', accent: '#FFC93C', soft: '#FFF3E6', dark: '#3B1F1A' };
  return {
    '--a-primary': theme.primary, '--a-accent': theme.accent, '--a-soft': theme.soft, '--a-dark': theme.dark,
  } as CSSProperties;
}

function prizeTypeLabel(type: string): string {
  return ({ points: '积分', coupon: '优惠券', coupon_percent: '折扣券', free_shipping: '免邮券', physical: '实物好礼', thanks: '谢谢参与' } as Record<string, string>)[type] || '好礼';
}

function referralTierText(tier: any, baseCents = 0): string {
  if (tier?.rewardType === 'fixed') return `¥${((Number(tier.fixedRewardCents) || 0) / 100).toFixed(2)}`;
  const percent = Number(tier?.rewardPercent) || 0;
  const approx = baseCents > 0 ? `（约 ¥${(Math.round(baseCents * percent / 100) / 100).toFixed(2)}）` : '';
  return `${percent}%${approx}`;
}

function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function referralConditionText(referral: any): string {
  const parts: string[] = [];
  if (referral?.requireDesignatedProduct !== false) parts.push('购买指定商品');
  if (Number(referral?.minCumulativePaidCents) > 0) parts.push(`累计已支付满 ¥${(Number(referral.minCumulativePaidCents) / 100).toFixed(2).replace(/\.00$/, '')}`);
  return parts.length ? parts.join('，且') : '满足参与条件';
}

function eventSummary(event: ActivityView['myEvents'][number]): string {
  const r = event.result || {};
  if (event.kind === 'queue') return r.alreadyJoined ? `排队号 #${r.number}` : `取号 #${r.number}${r.lucky ? ' · 幸运号' : ''}`;
  return r.title || r.prize?.name || r.prizeName || '参与活动';
}

function ResultIcon({ type }: { type: string }) {
  if (type === 'queue') return <Clock3 size={14} />;
  if (type === 'referral') return <Users size={14} />;
  return <Gift size={14} />;
}

export default function ActivityPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const feed = useFetch<{ activity: ActivityView }>(() => api(`/activities/${id}`, { token: guestToken() }), [id]);
  const activity = feed.data?.activity || null;
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [queueBusy, setQueueBusy] = useState(false);
  const [lotteryAnimating, setLotteryAnimating] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [result, setResult] = useState<DrawResult | null>(null);
  const [resultOpen, setResultOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    setRotation(0); setSpinning(false); setBusy(false); setQueueBusy(false);
    setLotteryAnimating(false); setHighlight(0); setResult(null); setResultOpen(false);
    return () => { if (timerRef.current) window.clearTimeout(timerRef.current); };
  }, [id]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const lotteryPrizes: Prize[] = useMemo(() => (activity?.type === 'lottery' ? (activity.config?.prizes || []) : []), [activity]);
  useEffect(() => {
    if (!lotteryAnimating || lotteryPrizes.length === 0) return undefined;
    const timer = window.setInterval(() => setHighlight((value) => (value + 1) % lotteryPrizes.length), 85);
    return () => window.clearInterval(timer);
  }, [lotteryAnimating, lotteryPrizes.length]);

  const refresh = () => {
    if (feed.loading) return;
    feed.reload();
  };

  const finishDraw = (drawResult: DrawResult) => {
    setResult(drawResult);
    setResultOpen(true);
  };

  const joinDraw = async () => {
    if (!activity || busy || spinning) return;
    setBusy(true);
    try {
      const response = await api<JoinResponse>(`/activities/${activity.id}/join`, { method: 'POST', token: guestToken(), body: {} });
      const draw = response.result as DrawResult;
      if (activity.type === 'wheel') {
        const prizes: Prize[] = activity.config.prizes || [];
        const n = Math.max(2, prizes.length);
        const sector = 360 / n;
        const base = ((rotation % 360) + 360) % 360;
        const targetMod = (360 - (draw.prizeIndex * sector + sector / 2)) % 360;
        const delta = (targetMod - base + 360) % 360;
        setSpinning(true);
        setBusy(false);
        setRotation(rotation + 360 * 5 + delta);
        if (timerRef.current) window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => {
          setSpinning(false);
          finishDraw(draw);
          feed.reload();
        }, 4400);
        return;
      }
      if (activity.type === 'lottery') {
        setLotteryAnimating(true);
        await sleep(950);
        setLotteryAnimating(false);
      } else {
        await sleep(650);
      }
      finishDraw(draw);
      setBusy(false);
      feed.reload();
    } catch (error: any) {
      setBusy(false);
      toast(error?.message || '操作失败，请稍后再试', 'error');
    }
  };

  const joinQueue = async () => {
    if (!activity || queueBusy) return;
    setQueueBusy(true);
    try {
      const response = await api<JoinResponse>(`/activities/${activity.id}/join`, { method: 'POST', token: guestToken(), body: {} });
      const r = response.result || {};
      if (r.reward?.delivered) toast(`幸运号！${r.reward.message}`, 'success');
      else if (r.alreadyJoined) toast(r.message || '你已取号', 'info');
      else toast(r.message || '取号成功', 'success');
      feed.reload();
    } catch (error: any) {
      toast(error?.message || '取号失败，请稍后再试', 'error');
    } finally {
      setQueueBusy(false);
    }
  };

  if (feed.loading && !activity) {
    return (
      <div className="activity-page">
        <div className="simple-topbar"><button type="button" className="icon-btn icon-btn--glass" aria-label="返回" onClick={() => navigate(-1)}><ChevronLeft size={22} /></button></div>
        <LoadingBlock label="正在进入活动会场…" minHeight={360} />
      </div>
    );
  }
  if (feed.error || !activity) {
    return (
      <div className="activity-page">
        <div className="simple-topbar"><button type="button" className="icon-btn icon-btn--glass" aria-label="返回" onClick={() => navigate(-1)}><ChevronLeft size={22} /></button></div>
        <ErrorBlock message={feed.error || '活动不存在或已结束'} onRetry={feed.reload} />
        <div className="center"><Link to="/activities" className="btn btn-ghost">看看其他活动 <ArrowRight size={15} /></Link></div>
      </div>
    );
  }

  const config = activity.config || {};
  const state = activity.state;
  const isActive = activity.status === 'active';
  const wheelPrizes: Prize[] = config.prizes || [];
  const referral = state.referral;
  const nextReferralTier = referral && !referral.rewarded && Array.isArray(referral.rewardTiers)
    ? referral.rewardTiers[Math.min(referral.qualifiedInvites, referral.rewardTiers.length - 1)]
    : null;
  const referralQueue = referral?.myQueue || referral?.queue || null;
  const referralDrawMs = referralQueue?.drawAt ? new Date(referralQueue.drawAt).getTime() - nowMs : 0;
  const referralDrawDue = Boolean(referralQueue?.drawAt) && referralDrawMs <= 0;
  const referralCanDrawNow = Boolean(referral?.lotteryEligible && !referral.lotteryDrawn && referralQueue?.drawAt && referralDrawDue);
  const referralNextRoundActive = Boolean(referral?.queue && referral?.myQueue && referral.queue.roundNo !== referral.myQueue.roundNo);
  const referralTimeline = referralQueue?.timeline || referral?.queueTimeline || [];
  const referralRequireProduct = referral?.requireDesignatedProduct !== false;
  const referralMinPaidCents = Number(referral?.minCumulativePaidCents) || 0;
  const referralPaidCents = Number(referral?.cumulativePaidCents) || 0;
  const referralCondition = referral ? referralConditionText(referral) : '';
  const referralPaidPercent = referralMinPaidCents > 0 ? Math.min(100, Math.round((referralPaidCents / referralMinPaidCents) * 100)) : 100;
  const queue = state.queue;
  const inviteLink = user ? `${window.location.origin}/#/shop?ref=${user.inviteCode}` : '';
  const theme = venueStyle(activity);
  const heroGradient = { background: `linear-gradient(155deg, ${activity.theme?.primary} 0%, ${activity.theme?.dark} 100%)` };

  const handleCopy = async () => {
    const ok = await copyText(inviteLink);
    toast(ok ? '邀请链接已复制，发给好友即可' : '复制失败，请手动复制', ok ? 'success' : 'error');
  };
  const handleShare = async () => {
    if (navigator.share) {
      try { await navigator.share({ title: activity.name, text: `${activity.subtitle}｜${inviteLink}`, url: inviteLink }); return; } catch { /* cancelled */ }
    }
    handleCopy();
  };

  const spinDisabled = !isActive || spinning || busy || state.availableSpins <= 0;

  return (
    <div className="activity-page" style={theme}>
      <section className="activity-hero" style={heroGradient}>
        <div className="activity-hero__noise" aria-hidden="true" />
        <div className="activity-top">
          <button type="button" className="icon-btn icon-btn--glass" aria-label="返回" onClick={() => navigate(-1)}><ChevronLeft size={22} /></button>
          <span>活动详情</span>
          <button type="button" className="icon-btn icon-btn--glass" aria-label="刷新活动状态" onClick={refresh}><RefreshCw size={18} /></button>
        </div>
        <div className="activity-hero__body">
          <span className="activity-hero__emoji">{activity.emoji}</span>
          <div className="activity-hero__copy">
            <span className="activity-hero__type"><ResultIcon type={activity.type} /> {activity.plugin?.name || '限时活动'}</span>
            <h1>{activity.name}</h1>
            <p>{activity.subtitle}</p>
          </div>
        </div>
        {config.description ? <p className="activity-hero__desc">{config.description}</p> : null}
        <div className="activity-hero__meta">
          <span><i /> {isActive ? '活动进行中' : '活动暂未开放'}</span>
          {(activity.type === 'wheel' || activity.type === 'lottery') ? <span>今日还可抽 {state.availableSpins} 次</span> : null}
          {activity.type === 'referral' && referral ? <span>{referral.lotteryDrawn ? '已完成本轮抽奖' : referral.lotteryEligible ? (referralQueue?.drawAt ? (referralCanDrawNow ? '满额抽奖已开启' : '排队倒计时中') : '抽奖排队中') : referral.hasPurchaseQualification ? `推荐进度 ${Math.min(referral.qualifiedInvites, referral.requiredInvites)}/${referral.requiredInvites}` : '满足参与条件解锁推荐资格'}</span> : null}
        </div>
      </section>

      <div className="activity-body">
        {/* ------------------------------ 大转盘 ------------------------------ */}
        {activity.type === 'wheel' ? (
          <>
            <section className="wheel-panel">
              <div className="wheel-stage">
                <div className="wheel-pointer" aria-hidden="true"><span /></div>
                <div className="wheel-ring">
                  <img
                    className="wheel-img"
                    src={assetUrl(activity.wheelImageUrl || `/api/activities/${activity.id}/wheel.png`)}
                    alt={`${activity.name}转盘`}
                    style={{ transform: `rotate(${rotation}deg)` }}
                    draggable={false}
                  />
                </div>
                <div className="wheel-center-badge" aria-hidden="true"><Sparkles size={22} /></div>
              </div>
              <div className="wheel-legend">
                {wheelPrizes.map((prize) => (
                  <div className="wheel-legend__item" key={prize.id}>
                    <span>{prize.emoji}</span><strong>{prize.shortName || prize.name}</strong>
                  </div>
                ))}
              </div>
              <button type="button" className="btn btn-primary btn-block btn-lg activity-spin-btn" disabled={spinDisabled} onClick={joinDraw}>
                {spinning ? <><Spinner light size={18} /> 转盘转动中…</> : state.availableSpins > 0 ? <><Sparkles size={18} /> {busy ? '正在抽奖…' : `立即抽奖（剩余 ${state.availableSpins} 次）`}</> : '今日次数已用完'}
              </button>
              {state.availableSpins === 0 ? <p className="activity-hint"><Info size={14} /> 每日 0 点刷新抽奖次数，明天再来试试手气。</p> : null}
            </section>
          </>
        ) : null}

        {/* ------------------------------ 幸运抽奖 ------------------------------ */}
        {activity.type === 'lottery' ? (
          <section className="lottery-panel">
            <div className="lottery-grid">
              {lotteryPrizes.map((prize, index) => (
                <div className={`lottery-prize ${lotteryAnimating && highlight === index ? 'is-highlight' : ''}`} key={prize.id}>
                  <span className="lottery-prize__emoji">{prize.emoji}</span>
                  <strong>{prize.name}</strong>
                  <em>{prizeTypeLabel(prize.type)}</em>
                  {prize.stock >= 0 && prize.type !== 'thanks' ? <small>剩余 {prize.stock}</small> : null}
                </div>
              ))}
            </div>
            <button type="button" className="btn btn-primary btn-block btn-lg activity-spin-btn" disabled={spinDisabled} onClick={joinDraw}>
              {busy ? <><Spinner light size={18} /> 正在开奖…</> : state.availableSpins > 0 ? <><Sparkles size={18} /> 立即抽奖（今日还可抽 {state.availableSpins} 次）</> : '今日次数已用完'}
            </button>
            {state.availableSpins === 0 ? <p className="activity-hint"><Info size={14} /> 每日 0 点刷新抽奖次数，明天再来吧。</p> : null}
          </section>
        ) : null}

        {/* ------------------------------ 排队 ------------------------------ */}
        {activity.type === 'queue' && queue ? (
          <section className="queue-panel">
            <div className="queue-live">
              <div>
                <span>当前叫号</span>
                <strong>{queue.currentServing ? `#${String(queue.currentServing).padStart(3, '0')}` : '—'}</strong>
              </div>
              <div><span>排队中</span><strong>{queue.waitingCount}</strong></div>
              <div><span>已叫号</span><strong>{queue.servedCount}</strong></div>
            </div>
            {queue.mine ? (
              queue.mine.status === 'waiting' ? (
                <div className="queue-ticket">
                  <div className="queue-ticket__head"><span>我的排队号</span><em>等待叫号中</em></div>
                  <div className="queue-ticket__no">#{String(queue.mine.number).padStart(3, '0')}</div>
                  <div className="queue-ticket__stats">
                    <div><span>当前排在第</span><strong>{queue.mine.position} 位</strong></div>
                    <div><span>前面还有</span><strong>{queue.mine.aheadCount} 人</strong></div>
                    <div><span>预计等待</span><strong>约 {queue.mine.estimatedWaitMinutes} 分钟</strong></div>
                  </div>
                  {queue.mine.reward?.delivered ? <p className="queue-ticket__reward">🎉 幸运号奖励：{queue.mine.reward.message || queue.mine.reward.title}</p> : null}
                  <p className="queue-ticket__note">请留意叫号进度，过号需重新取号；刷新页面可查看最新进度。</p>
                  <button type="button" className="btn btn-ghost btn-block" onClick={refresh} disabled={feed.loading}>{feed.loading ? <Spinner size={16} /> : <RefreshCw size={16} />} 刷新排队进度</button>
                </div>
              ) : (
                <div className="queue-served">
                  <CheckCircle2 size={34} />
                  <h3>你的号码 #{String(queue.mine.number).padStart(3, '0')} 已被叫到</h3>
                  <p>请保持手机畅通，工作人员会尽快与你联系。</p>
                  {queue.mine.reward?.delivered ? <p className="queue-ticket__reward">🎉 幸运号奖励：{queue.mine.reward.title}</p> : null}
                  <button type="button" className="btn btn-ghost" onClick={refresh}>刷新状态</button>
                </div>
              )
            ) : (
              <div className="queue-join">
                <p>今日已发 {queue.totalIssued} / {config.maxPerDay || 100} 个号码</p>
                <button type="button" className="btn btn-primary btn-block btn-lg" disabled={queueBusy || queue.totalIssued >= (config.maxPerDay || 100)} onClick={joinQueue}>
                  {queueBusy ? <Spinner light size={18} /> : <Clock3 size={18} />} {queue.totalIssued >= (config.maxPerDay || 100) ? '今日号已发完' : '立即取号排队'}
                </button>
              </div>
            )}
            <div className="queue-lucky">
              <div><span>幸运号码</span><strong>{(config.luckyPositions || []).map((n: number) => `#${n}`).join('  ')}</strong></div>
              <p>抽中幸运号，直接获得「{config.luckyReward?.title || '专属好礼'}」。</p>
            </div>
          </section>
        ) : null}

        {/* ------------------------------ 推三返一 ------------------------------ */}
        {activity.type === 'referral' && referral ? (
          <section className="referral-panel">
            {!referral.hasPurchaseQualification ? (
              <div className="notice-box notice-box--warm">
                <Info size={17} />
                <div><strong>参与条件：{referralCondition}</strong><p>满足条件后才可邀请好友参与；推荐过程中不退款、不退货。</p></div>
              </div>
            ) : null}

            <div className="referral-progress-card">
              <div className="referral-progress-card__head">
                <div><span>成功推荐进度</span><strong>{Math.min(referral.qualifiedInvites, referral.requiredInvites)} / {referral.requiredInvites}</strong></div>
                <span className="referral-wheel-badge">{referral.rewardCents > 0 ? `已到账 ¥${(referral.rewardCents / 100).toFixed(2)}` : referral.hasPurchaseQualification ? '已获得推荐资格' : '待满足参与条件'}</span>
              </div>
              {referralMinPaidCents > 0 && !referral.hasPurchaseQualification ? (
                <div className="referral-amount-gate">
                  <div><span>累计已支付金额</span><strong>¥{(referralPaidCents / 100).toFixed(2)} <em>/ ¥{(referralMinPaidCents / 100).toFixed(2)}</em></strong></div>
                  <div className="referral-queue-bar"><i style={{ width: `${referralPaidPercent}%` }} /></div>
                  <p>{referralPaidCents >= referralMinPaidCents ? '已满足累计金额门槛' : `还差 ¥${Math.max(0, (referralMinPaidCents - referralPaidCents) / 100).toFixed(2)}${referralRequireProduct ? '，并需购买指定商品' : ''}`}</p>
                </div>
              ) : null}
              {referralRequireProduct ? <div className="referral-qualify-products">
                <h3>指定商品 <small>参与条件之一 · 购买并支付</small></h3>
                {referral.qualifyingProducts.map((product) => (
                  <Link key={product.id} to={`/product/${product.id}`} className="referral-product">
                    <span className="referral-product__media"><img src={assetUrl(product.image)} alt="" /></span>
                    <span className="referral-product__info"><strong>{product.title}</strong><em>¥{(product.priceCents / 100).toFixed(2)}</em></span>
                    <span className={`referral-product__action ${referral.hasPurchaseQualification ? 'is-done' : ''}`}>{referral.hasPurchaseQualification ? '已获资格' : '去购买'}</span>
                  </Link>
                ))}
              </div> : null}
              <div className="referral-dots">
                {Array.from({ length: referral.requiredInvites }).map((_, index) => {
                  const done = index < Math.min(referral.qualifiedInvites, referral.requiredInvites);
                  return (
                    <div key={index} className={`referral-dot ${done ? 'is-done' : ''}`}>
                      <span>{done ? <CheckCircle2 size={20} /> : <Users size={18} />}</span>
                      <em>好友 {index + 1}</em>
                    </div>
                  );
                })}
              </div>
              <div className="referral-tiers">
                <div className="referral-tiers__title">阶梯奖励 <small>每成功推荐 1 位好友，对应一档奖励立即到账</small></div>
                {referral.rewardTiers.map((tier, index) => {
                  const paid = referral.paidTiers?.includes(index + 1);
                  const reached = referral.qualifiedInvites >= index + 1;
                  return (
                    <div key={index} className={`referral-tier ${paid ? 'is-paid' : reached ? 'is-reached' : ''}`}>
                      <span className="referral-tier__no">第 {index + 1} 位</span>
                      <div><strong>{referralTierText(tier, referral.qualifyingAmountCents)}</strong><em>{paid ? '已到账' : reached ? '结算中' : '待推荐'}</em></div>
                    </div>
                  );
                })}
              </div>
              <p className="referral-progress-note">
                {referral.rewarded
                  ? `全部 ${referral.requiredInvites} 档阶梯奖励已到账（共 ¥${(referral.rewardCents / 100).toFixed(2)}），已获得满额抽奖资格。`
                  : !referral.hasPurchaseQualification
                    ? `满足参与条件（${referralCondition}）后，即可邀请好友参与；推荐过程中不退款、不退货。`
                    : nextReferralTier
                      ? `还差 ${Math.max(0, referral.requiredInvites - Math.min(referral.qualifiedInvites, referral.requiredInvites))} 位好友购买指定商品；下一位成功推荐可领第 ${Math.min(referral.qualifiedInvites + 1, referral.requiredInvites)} 档奖励 ${referralTierText(nextReferralTier, referral.qualifyingAmountCents)}。全部 ${referral.requiredInvites} 档到账后获得抽奖资格。`
                      : '继续邀请好友购买指定商品，完成全部阶梯后获得抽奖资格。'}
              </p>
              {referral.hasPurchaseQualification ? (
                <>
                  <div className="referral-actions">
                    <button type="button" className="btn btn-primary" onClick={handleShare}><Share2 size={17} /> 邀请好友</button>
                    <button type="button" className="btn btn-ghost" onClick={handleCopy}><Copy size={16} /> 复制链接</button>
                  </div>
                  <div className="referral-link"><span>我的专属邀请链接</span><code>{inviteLink}</code></div>
                </>
              ) : (
                <div className="referral-locked"><Info size={14} /> 满足参与条件后，这里会解锁你的专属邀请链接。</div>
              )}
            </div>

            <div className="referral-reward-card">
              <div className="referral-reward-card__head">
                <div><TrophyIcon size={18} /><span>排队抽奖</span></div>
                <strong>{referral.lotteryDrawn ? '本轮已抽奖' : referral.lotteryEligible ? (referralQueue?.thresholdReached ? (referralCanDrawNow ? '可抽奖' : '倒计时中') : '排队中') : '未获资格'}</strong>
              </div>
              {referralQueue ? (
                <div className="referral-queue-box">
                  <div className="referral-queue-box__top">
                    <div><span>第 {referralQueue.roundNo} 轮排队人数</span><strong>{referralQueue.participants} <em>/ {referralQueue.threshold} 人</em></strong></div>
                    <span className="referral-queue-pill">{referralQueue.thresholdReached ? '已满额，倒计时中' : `还差 ${referralQueue.remaining} 人`}</span>
                  </div>
                  <div className="referral-queue-bar"><i style={{ width: `${Math.min(100, Math.round((referralQueue.participants / Math.max(1, referralQueue.threshold)) * 100))}%` }} /></div>
                  {referralQueue.thresholdReached && referralQueue.drawAt ? (
                    <div className="referral-countdown">
                      <Clock3 size={15} />
                      {referralDrawDue ? <span>倒计时已结束，抽奖已开启</span> : <span>距离开奖还有 <b>{formatCountdown(referralDrawMs)}</b></span>}
                      <em>{fmtDateTime(referralQueue.drawAt)}</em>
                    </div>
                  ) : (
                    <p className="referral-queue-tip">满 {referralQueue.threshold} 人后开始 24 小时倒计时；目前还差 {referralQueue.remaining} 人。</p>
                  )}
                  {referralTimeline.length ? (
                    <div className="referral-queue-timeline">
                      <div className="referral-queue-timeline__head">每天人数累加 <small>新增 / 累计</small></div>
                      {referralTimeline.map((day) => {
                        const maxTotal = Math.max(1, referralTimeline[referralTimeline.length - 1]?.cumulative || referralQueue.participants);
                        return (
                          <div className="referral-queue-day" key={day.date}>
                            <span>{day.date.slice(5)}</span>
                            <div className="referral-queue-day__bar"><i style={{ width: `${Math.max(3, Math.round((day.cumulative / maxTotal) * 100))}%` }} /></div>
                            <strong>{day.cumulative} 人</strong>
                            <em>+{day.added}</em>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              ) : (
                <p>成功推荐并拿到返还后自动进入排队；满 {referral.drawThreshold} 人开始 24 小时倒计时。</p>
              )}
              {referralNextRoundActive && referral.queue ? (
                <div className="referral-next-round">
                  <span>下一轮排队已开始 · 第 {referral.queue.roundNo} 轮</span>
                  <strong>{referral.queue.participants} / {referral.queue.threshold} 人</strong>
                </div>
              ) : null}
              {referral.prizePublic ? (
                <>
                  <div className="referral-pool-card">
                    <div><span>实时奖金池</span><strong>¥{(Number(referralQueue?.poolCents ?? 0) / 100).toFixed(2)}</strong></div>
                    <p>每增加 1 人排队，奖金池 +¥{(Number(referralQueue?.poolIncrementCents ?? referral.poolIncrementCents ?? 0) / 100).toFixed(2)}，最高 ¥{(Number(referralQueue?.poolCapCents ?? referral.poolCapCents ?? 0) / 100).toFixed(2)}{referralQueue?.poolReachedCap ? ' · 已封顶' : ''}</p>
                  </div>
                  {(referral.drawPool || []).length ? (
                    <div className="referral-draw-pool">
                      {(referral.drawPool || []).map((prize) => <span key={prize.id}>{prize.emoji} {prize.name}</span>)}
                    </div>
                  ) : null}
                </>
              ) : null}
              {referral.lotteryDrawn ? (
                <div className="referral-draw-result">
                  <strong>抽奖结果</strong>
                  <span>{referral.lotteryDraw?.reward?.message || referral.lotteryDraw?.prize?.name || '已抽奖'}</span>
                </div>
              ) : (
                <>
                  {!referral.lotteryEligible ? <p className="referral-progress-note">成功推荐并拿到全部返还后，才会获得抽奖资格并进入排队；没有资格不能抽奖。</p> : null}
                  <button type="button" className="btn btn-primary btn-block btn-lg" disabled={!isActive || busy || !referralCanDrawNow} onClick={joinDraw}>
                    {busy ? <><Spinner light size={18} /> 正在抽奖…</> : !referral.lotteryEligible ? '完成推荐并拿到返还后可抽奖'
                      : !referralQueue?.thresholdReached ? `排队中 · 满 ${referralQueue?.threshold ?? referral.drawThreshold} 人后开始 24h 倒计时`
                        : referralDrawDue ? <><Sparkles size={18} /> 立即参加满额抽奖</> : `距离开奖 ${formatCountdown(referralDrawMs)}`}
                  </button>
                </>
              )}
              <p className="referral-progress-note">
                {referral.lotteryEligible && referralQueue ? `你正在第 ${referralQueue.roundNo} 轮排队 · 本轮已有 ${referralQueue.participants} 人 · 每位本轮资格用户仅可抽奖一次` : `本轮排队已有 ${referralQueue?.participants ?? 0} 人，满 ${referralQueue?.threshold ?? referral.drawThreshold} 人后开始 24 小时倒计时`}
              </p>
            </div>

            {referral.invitedFriends?.length ? (
              <div className="referral-friends">
                <div className="section-head"><h2>我邀请的好友 <small>{referral.invitedCount} 人</small></h2></div>
                <ul>
                  {referral.invitedFriends.map((friend) => (
                    <li key={friend.id}>
                      <span className="friend-avatar">{friend.name.slice(0, 1)}</span>
                      <div><strong>{friend.name}</strong><em>{fmtDateTime(friend.joinedAt)} 加入</em></div>
                      <span className={`friend-status ${friend.counted ? 'is-done' : ''}`}>{friend.counted ? '已成功推荐' : friend.qualified ? '已购买（不计入）' : '待购买指定商品'}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {referral.rewards?.length ? (
              <div className="referral-rewards">
                <div className="section-head"><h2>已到账奖励</h2></div>
                {referral.rewards.map((reward) => (
                  <div className="reward-row" key={reward.id}>
                    <span><CheckCircle2 size={17} /></span>
                    <div><strong>{reward.title}</strong><em>{fmtDateTime(reward.createdAt)}</em></div>
                    <b>{reward.amountCents > 0 ? `+¥${(reward.amountCents / 100).toFixed(2)}` : '已发放'}</b>
                  </div>
                ))}
              </div>
            ) : null}

          </section>
        ) : null}

        {/* ------------------------------ 通用 / 新玩法 fallback ------------------------------ */}
        {!['wheel', 'lottery', 'queue', 'referral'].includes(activity.type) ? (
          <section className="generic-activity">
            <Info size={18} />
            <h3>{activity.plugin?.name || '新玩法'}即将开放</h3>
            <p>{activity.config?.description || '活动引擎已接入新玩法插件，点击下方按钮立即尝鲜。'}</p>
            <button type="button" className="btn btn-primary btn-block btn-lg" disabled={spinDisabled} onClick={joinDraw}>
              {busy ? <><Spinner light size={18} /> 处理中…</> : '立即参与'}
            </button>
          </section>
        ) : null}

        {config.rules?.length ? (
          <section className="activity-rules">
            <h2>活动规则</h2>
            <ol>{config.rules.map((rule: string, index: number) => <li key={index}>{rule}</li>)}</ol>
          </section>
        ) : null}

        {activity.myEvents?.length ? (
          <section className="my-events">
            <h2>我的参与记录</h2>
            <ul>
              {activity.myEvents.map((event) => (
                <li key={event.id}>
                  <span className={`event-dot event-dot--${event.kind}`}><ResultIcon type={event.kind} /></span>
                  <div><strong>{eventSummary(event)}</strong><em>{fmtDateTime(event.createdAt)}</em></div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>

      <PrizeResultModal open={resultOpen} onClose={() => setResultOpen(false)} result={result} kicker={activity.name} />
    </div>
  );
}
