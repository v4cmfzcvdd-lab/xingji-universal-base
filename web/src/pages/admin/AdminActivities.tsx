import { useEffect, useMemo, useState } from 'react';
import {
  Plus, RefreshCw, Pencil, Play, Pause, BellRing, Users, Ticket, Clock3, Gift, Sparkles, Settings2, ChevronRight, Megaphone, Trash2,
} from 'lucide-react';
import { adminToken, api } from '../../lib/api';
import { useFetch } from '../../lib/hooks';
import { toast } from '../../lib/toast';
import { fmtDateTime } from '../../lib/format';
import type { Activity, AdminActivityType, Product } from '../../lib/types';
import AdminPageHeader from '../../components/AdminPageHeader';
import { EmptyState, ErrorBlock, LoadingBlock, Modal, Spinner } from '../../components/ui';

const TYPE_ICON: Record<string, any> = { wheel: Ticket, lottery: Gift, queue: Clock3, referral: Users };
const STATUS_OPTIONS = [{ value: 'active', label: '进行中' }, { value: 'paused', label: '已暂停' }, { value: 'ended', label: '已结束' }];

const PRIZE_TYPE_OPTIONS = [
  { value: 'points', label: '积分' },
  { value: 'coupon', label: '优惠券' },
  { value: 'coupon_percent', label: '折扣券' },
  { value: 'free_shipping', label: '免邮券' },
  { value: 'physical', label: '实物奖品' },
  { value: 'thanks', label: '谢谢参与' },
];

function newPrize(index: number): Record<string, any> {
  return {
    id: `p${Date.now().toString(36)}${index}`, name: '', shortName: '', emoji: '🎁',
    type: 'points', value: 50, weight: 10, stock: -1,
  };
}

/** 万元以内金额输入：界面按元编辑，配置保存为分。 */
function MoneyInput({ valueCents, onChange, placeholder = '0.00' }: { valueCents: number; onChange: (cents: number) => void; placeholder?: string }) {
  const [text, setText] = useState(valueCents ? String(Number((valueCents / 100).toFixed(2))) : '');
  useEffect(() => {
    const current = Number(text);
    const matches = text === '' || text === '.' || text === '0.'
      ? valueCents === 0
      : (Number.isFinite(current) && Math.round(current * 100) === Number(valueCents));
    if (!matches) setText(valueCents ? String(Number((valueCents / 100).toFixed(2))) : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valueCents]);
  return (
    <input
      type="text" inputMode="decimal" value={text} placeholder={placeholder}
      onChange={(event) => {
        const raw = event.target.value.replace(/[^\d.]/g, '');
        setText(raw);
        const n = Number(raw);
        onChange(Number.isFinite(n) ? Math.round(n * 100) : 0);
      }}
      aria-label="金额（元）"
    />
  );
}

function RulesEditor({ rules, onChange }: { rules: string[]; onChange: (next: string[]) => void }) {
  const list = Array.isArray(rules) ? rules : [];
  return (
    <div className="rules-editor">
      <div className="rules-editor__head">
        <strong>活动规则</strong>
        <button type="button" className="btn btn-ghost btn-sm" disabled={list.length >= 8} onClick={() => onChange([...list, ''])}><Plus size={14} /> 添加一条</button>
      </div>
      {list.map((rule, index) => (
        <div className="rule-row" key={index}>
          <input
            value={rule || ''} maxLength={140} placeholder={`规则 ${index + 1}，例如：每位用户每天可参与 1 次`}
            onChange={(event) => onChange(list.map((item, i) => (i === index ? event.target.value : item)))}
          />
          <button type="button" className="btn btn-ghost btn-sm" aria-label="删除规则" onClick={() => onChange(list.filter((_, i) => i !== index))}><Trash2 size={14} /></button>
        </div>
      ))}
      {!list.length ? <p className="muted-text">还没有活动规则，点击「添加一条」写清楚参与条件、奖励发放方式与注意事项。</p> : null}
    </div>
  );
}

function PrizeEditor({
  prizes, onChange, wheel = false, max = 12, title = '奖项设置',
}: { prizes: Record<string, any>[]; onChange: (next: Record<string, any>[]) => void; wheel?: boolean; max?: number; title?: string }) {
  const list = Array.isArray(prizes) ? prizes : [];
  const update = (index: number, patch: Record<string, any>) => onChange(list.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  const changeType = (index: number, type: string) => {
    const current = list[index] || {};
    let value = Number(current.value) || 0;
    if (['thanks', 'free_shipping', 'physical'].includes(type)) value = 0;
    else if (type === 'points' && value <= 0) value = 50;
    else if (type === 'coupon' && value <= 0) value = 500;
    else if (type === 'coupon_percent' && (value < 1 || value > 99)) value = 90;
    update(index, { type, value });
  };
  return (
    <div className="prize-editor">
      <div className="prize-editor__head">
        <div><strong>{title}</strong><span>共 {list.length} 个奖项{max ? `（最多 ${max} 个）` : ''}</span></div>
        <button type="button" className="btn btn-ghost btn-sm" disabled={list.length >= max} onClick={() => onChange([...list, newPrize(list.length)])}><Plus size={14} /> 添加奖项</button>
      </div>
      {list.map((prize, index) => {
        const type = PRIZE_TYPE_OPTIONS.some((item) => item.value === prize.type) ? prize.type : 'thanks';
        const needsValue = ['points', 'coupon', 'coupon_percent'].includes(type);
        const valueLabel = type === 'coupon' ? '券面额（元）' : type === 'coupon_percent' ? '折扣（90 表示 9 折）' : '积分数量';
        return (
          <div className="prize-row" key={prize.id || index}>
            <span className="prize-row__index">{index + 1}</span>
            <div className="prize-row__fields">
              <label className="field prize-field"><span>奖项名称</span><input value={prize.name || ''} maxLength={30} placeholder="例如：20元无门槛券" onChange={(event) => update(index, { name: event.target.value })} /></label>
              <label className="field prize-field prize-field--emoji"><span>图标</span><input value={prize.emoji || ''} maxLength={8} onChange={(event) => update(index, { emoji: event.target.value })} /></label>
              <label className="field prize-field"><span>奖品类型</span>
                <select value={type} onChange={(event) => changeType(index, event.target.value)}>
                  {PRIZE_TYPE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </label>
              {needsValue ? (
                <label className="field prize-field"><span>{valueLabel}</span>
                  {type === 'coupon'
                    ? <MoneyInput valueCents={Number(prize.value) || 0} onChange={(cents) => update(index, { value: cents })} />
                    : <input type="number" min={type === 'coupon_percent' ? 1 : 1} max={type === 'coupon_percent' ? 99 : undefined} value={prize.value ?? ''} onChange={(event) => update(index, { value: event.target.value === '' ? '' : Number(event.target.value) })} />}
                </label>
              ) : null}
              <label className="field prize-field"><span>中奖权重</span><input type="number" min={1} value={prize.weight ?? ''} placeholder="越大越容易中" onChange={(event) => update(index, { weight: event.target.value })} /></label>
              <div className="field prize-field"><span>库存</span>
                <div className="prize-stock">
                  {Number(prize.stock) < 0 ? <span className="prize-stock__unlimited">不限量</span> : <input type="number" min={0} value={prize.stock ?? 0} onChange={(event) => update(index, { stock: event.target.value })} />}
                  <button type="button" className="prize-stock__toggle" onClick={() => update(index, { stock: Number(prize.stock) < 0 ? 100 : -1 })}>{Number(prize.stock) < 0 ? '设置库存数量' : '改为不限量'}</button>
                </div>
              </div>
              {wheel ? <label className="field prize-field"><span>转盘简称（可选）</span><input value={prize.shortName || ''} maxLength={8} placeholder="转盘上显示的名称" onChange={(event) => update(index, { shortName: event.target.value })} /></label> : null}
            </div>
            <button type="button" className="btn btn-ghost btn-sm prize-remove" aria-label="删除奖项" onClick={() => onChange(list.filter((_, i) => i !== index))}><Trash2 size={14} /></button>
          </div>
        );
      })}
      {!list.length ? <p className="muted-text">还没有奖项。先添加至少一个非「谢谢参与」的奖项。</p> : null}
      <p className="prize-editor__hint">奖项名称与图标会展示给顾客；中奖权重越大，中奖概率越高；库存可选择不限量或填写具体数量。请至少保留一个非「谢谢参与」的奖项。</p>
    </div>
  );
}

function QualifyingProductsEditor({ products, selected, onChange }: { products: Product[]; selected: number[]; onChange: (ids: number[]) => void }) {
  const ids = (Array.isArray(selected) ? selected : []).map(Number);
  const toggle = (id: number) => onChange(ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]);
  return (
    <div className="qualify-products">
      <div className="qualify-products__head">
        <div><strong>指定商品 <em>必选</em></strong><span>推荐人必须先购买指定商品并完成支付，才能获得推荐资格；好友也要购买指定商品才计入推荐人数。</span></div>
        <span className="admin-chip admin-chip--green">已选 {ids.length} 个</span>
      </div>
      {products.length ? (
        <div className="product-pick-grid">
          {products.map((product) => {
            const checked = ids.includes(product.id);
            return (
              <label className={`product-pick ${checked ? 'is-on' : ''} ${product.status === 'archived' ? 'is-disabled' : ''}`} key={product.id}>
                <input type="checkbox" checked={checked} disabled={product.status === 'archived'} onChange={() => toggle(product.id)} />
                <div>
                  <strong>{product.title}</strong>
                  <span>¥{(product.priceCents / 100).toFixed(2)} · {product.status === 'published' ? '在售' : product.status === 'draft' ? '草稿' : '已归档'}{product.stock <= 10 ? ` · 库存 ${product.stock}` : ''}</span>
                </div>
              </label>
            );
          })}
        </div>
      ) : (
        <p className="muted-text">还没有商品，请先到「商品管理」创建并上架商品，再回来配置活动。</p>
      )}
    </div>
  );
}

function defaultRewardTier(index: number): Record<string, any> {
  const defaults = [20, 30, 50];
  return { rewardType: 'percent', rewardPercent: index < defaults.length ? defaults[index] : 10, fixedRewardCents: 0 };
}

function RewardTiersEditor({ tiers, required, onChange }: { tiers: Record<string, any>[]; required: number; onChange: (next: Record<string, any>[]) => void }) {
  const list = Array.from({ length: required }, (_, index) => (tiers[index] && typeof tiers[index] === 'object' ? tiers[index] : defaultRewardTier(index)));
  const update = (index: number, patch: Record<string, any>) => onChange(list.map((tier, i) => (i === index ? { ...tier, ...patch } : tier)));
  const changeType = (index: number, type: string) => {
    const current = list[index] || {};
    if (type === 'fixed') update(index, { rewardType: 'fixed', fixedRewardCents: Number(current.fixedRewardCents) > 0 ? current.fixedRewardCents : 1000 });
    else update(index, { rewardType: 'percent', rewardPercent: Number(current.rewardPercent) > 0 ? current.rewardPercent : 10 });
  };
  const percentTotal = list.reduce((sum, tier) => sum + (tier.rewardType === 'fixed' ? 0 : (Number(tier.rewardPercent) || 0)), 0);
  const hasPercent = list.some((tier) => tier.rewardType !== 'fixed');
  return (
    <div className="reward-tiers">
      <div className="reward-tiers__head">
        <div><strong>阶梯奖励 <em>每位好友一档</em></strong><span>成功推荐第 1、2、3…位好友，分别按对应档位立即发放奖励，每档可独立选择比例或固定金额。默认 20% + 30% + 50% = 100% 全额返还；全部档位到账后才获得抽奖资格。</span></div>
        {hasPercent ? <span className="admin-chip">比例档合计 {percentTotal}%</span> : null}
      </div>
      {list.map((tier, index) => {
        const type = tier.rewardType === 'fixed' ? 'fixed' : 'percent';
        return (
          <div className="reward-tier-row" key={index}>
            <span className="reward-tier-no">第 {index + 1} 位</span>
            <label className="field reward-tier-field"><span>奖励方式</span>
              <select value={type} onChange={(event) => changeType(index, event.target.value)}>
                <option value="percent">按比例</option>
                <option value="fixed">固定金额</option>
              </select>
            </label>
            {type === 'fixed' ? (
              <label className="field reward-tier-field"><span>推荐第 {index + 1} 位奖励（元）</span>
                <MoneyInput valueCents={Number(tier.fixedRewardCents) || 0} onChange={(cents) => update(index, { fixedRewardCents: cents })} />
              </label>
            ) : (
              <label className="field reward-tier-field"><span>推荐第 {index + 1} 位返还比例（%）</span>
                <input type="number" min={1} max={100} value={tier.rewardPercent ?? ''} onChange={(event) => update(index, { rewardPercent: event.target.value })} />
              </label>
            )}
            <span className="reward-tier-note">第 {index + 1} 位好友成功购买指定商品后到账</span>
          </div>
        );
      })}
      {hasPercent && percentTotal !== 100 ? <p className="pool-note">当前比例档合计为 {percentTotal}%。如果需要「推荐完成返还 100%」，请把各档比例合计配置为 100%。</p> : null}
    </div>
  );
}

function VisualActivityConfig({
  type, config, onPatch, luckyText, onLuckyTextChange, products,
}: { type: string; config: Record<string, any>; onPatch: (patch: Record<string, any>) => void; luckyText: string; onLuckyTextChange: (text: string) => void; products: Product[] }) {
  const rules = Array.isArray(config.rules) ? config.rules : [];
  const commonFields = (
    <>
      <label className="field field--full"><span>活动说明 <em>展示在活动页顶部</em></span>
        <textarea rows={2} maxLength={400} value={String(config.description || '')} placeholder="用一两句话向顾客说明活动内容" onChange={(event) => onPatch({ description: event.target.value })} />
      </label>
      <RulesEditor rules={rules} onChange={(next) => onPatch({ rules: next })} />
    </>
  );

  if (type === 'wheel' || type === 'lottery') {
    return (
      <>
        <div className="form-grid">
          <label className="field"><span>每人每天免费抽奖次数 <em>1-10 次</em></span>
            <input type="number" min={1} max={10} value={config.dailyLimit ?? ''} onChange={(event) => onPatch({ dailyLimit: event.target.value })} />
          </label>
        </div>
        <PrizeEditor
          prizes={config.prizes} onChange={(next) => onPatch({ prizes: next })}
          wheel={type === 'wheel'} max={type === 'wheel' ? 8 : 12}
          title={type === 'wheel' ? '转盘奖项' : '抽奖奖池'}
        />
        {commonFields}
      </>
    );
  }

  if (type === 'queue') {
    const luckyReward = config.luckyReward && typeof config.luckyReward === 'object' ? config.luckyReward : {};
    const rewardType = luckyReward.type === 'points' ? 'points' : 'coupon';
    return (
      <>
        <div className="form-grid">
          <label className="field"><span>平均每人服务时间（分钟）</span><input type="number" min={1} max={60} value={config.minutesPerPerson ?? ''} onChange={(event) => onPatch({ minutesPerPerson: event.target.value })} /></label>
          <label className="field"><span>每日最多发号量</span><input type="number" min={10} max={100000} value={config.maxPerDay ?? ''} onChange={(event) => onPatch({ maxPerDay: event.target.value })} /></label>
          <label className="field field--full"><span>幸运号码 <em>用逗号分隔，例如 1, 6, 16</em></span>
            <input value={luckyText} placeholder="1, 6, 16" onChange={(event) => onLuckyTextChange(event.target.value)} />
          </label>
          <label className="field"><span>幸运号奖励类型</span>
            <select value={rewardType} onChange={(event) => onPatch({ luckyReward: { ...luckyReward, type: event.target.value, value: event.target.value === 'points' ? 100 : 3000 } })}>
              <option value="coupon">优惠券</option>
              <option value="points">积分</option>
            </select>
          </label>
          <label className="field"><span>{rewardType === 'coupon' ? '优惠券面额（元）' : '积分数量'}</span>
            {rewardType === 'coupon'
              ? <MoneyInput valueCents={Number(luckyReward.value) || 0} onChange={(cents) => onPatch({ luckyReward: { ...luckyReward, value: cents } })} />
              : <input type="number" min={1} value={luckyReward.value ?? ''} onChange={(event) => onPatch({ luckyReward: { ...luckyReward, value: event.target.value === '' ? '' : Number(event.target.value) } })} />}
          </label>
          <label className="field field--full"><span>奖励名称</span>
            <input value={luckyReward.title || ''} maxLength={30} placeholder="例如：30元无门槛券" onChange={(event) => onPatch({ luckyReward: { ...luckyReward, title: event.target.value } })} />
          </label>
        </div>
        {commonFields}
      </>
    );
  }

  if (type === 'referral') {
    const required = Math.min(20, Math.max(1, Math.floor(Number(config.requiredInvites) || 3)));
    const requireDesignatedProduct = config.requireDesignatedProduct !== false;
    const minCumulativePaidCents = Math.max(0, Math.floor(Number(config.minCumulativePaidCents ?? 50000) || 0));
    const rawTiers = Array.isArray(config.rewardTiers) ? config.rewardTiers : [];
    const tiers = Array.from({ length: required }, (_, index) => (rawTiers[index] && typeof rawTiers[index] === 'object' ? rawTiers[index] : defaultRewardTier(index)));
    const changeRequired = (raw: string) => {
      const n = Math.min(20, Math.max(1, Math.floor(Number(raw) || 3)));
      const next = Array.from({ length: n }, (_, index) => tiers[index] || defaultRewardTier(index));
      onPatch({ requiredInvites: n, rewardTiers: next });
    };
    return (
      <>
        <div className="pool-note pool-note--referral">
          <strong>推三返一 · 阶梯返还流程</strong>
          <span>① 满足参与条件（指定商品和/或累计已支付金额门槛）→ 获得推荐资格（推荐过程中不退款、不退货）→ ② 每成功推荐 1 位好友购买指定商品，立即领取对应档位奖励 → ③ 全部档位到账后获得抽奖资格并自动进入当前轮排队 → ④ 本轮满额后开始 24 小时倒计时，倒计时结束本轮资格用户可手动抽奖一次；之后新资格用户自动进入下一轮。</span>
        </div>
        <div className="form-grid">
          <label className="field"><span>参与条件 1：必须购买指定商品</span>
            <select value={requireDesignatedProduct ? 'yes' : 'no'} onChange={(event) => onPatch({ requireDesignatedProduct: event.target.value === 'yes' })}>
              <option value="yes">启用：必须购买指定商品</option>
              <option value="no">关闭：不限制购买的商品</option>
            </select>
          </label>
          <label className="field"><span>参与条件 2：累计已支付金额门槛（元）<em>0 为不限制</em></span>
            <MoneyInput valueCents={minCumulativePaidCents} onChange={(cents) => onPatch({ minCumulativePaidCents: cents })} />
          </label>
        </div>
        <div className="pool-note">
          <strong>参与资格（两项均可独立选择，至少启用一项）</strong>
          <span>条件 1 开启时必须购买指定商品；条件 2 大于 0 时，用户在本商城的全部已支付订单累计实付金额必须达到门槛（默认 ¥500）。两项同时启用时必须同时满足；只开金额门槛时，返还基数按达到门槛时的累计已支付金额计算；只开指定商品条件时，返还基数仍为指定商品订单小计。退款、取消订单不计入累计。</span>
        </div>
        {requireDesignatedProduct ? (
          <QualifyingProductsEditor
            products={products}
            selected={Array.isArray(config.qualifyingProductIds) ? config.qualifyingProductIds : []}
            onChange={(ids) => onPatch({ qualifyingProductIds: ids })}
          />
        ) : null}
        <div className="form-grid">
          <label className="field"><span>成功推荐几人（阶梯档数）<em>1-20 人</em></span><input type="number" min={1} max={20} value={required} onChange={(event) => changeRequired(event.target.value)} /></label>
          <label className="field"><span>满多少人排队后开始 24 小时倒计时 <em>默认 500 人</em></span><input type="number" min={1} max={100000} value={config.drawThreshold ?? ''} onChange={(event) => onPatch({ drawThreshold: event.target.value })} /></label>
        </div>
        <RewardTiersEditor tiers={tiers} required={required} onChange={(next) => onPatch({ rewardTiers: next })} />
        <div className="pool-note">
          <strong>排队与 24 小时倒计时</strong>
          <span>只有全部阶梯奖励到账（即完成推荐）的用户才能进入排队；本轮达到上方人数后开始 24 小时倒计时，倒计时结束前不能抽奖，结束后本轮资格用户可各自抽奖一次。开奖后新获得资格的用户自动进入下一轮并从 0 累计。返还基数：指定商品的订单小计（不超过该订单实付金额）。</span>
        </div>
        <div className="form-grid">
          <label className="field"><span>奖品价值公开模式 <em>前台展示方式</em></span>
            <select value={config.prizePublic === false ? 'hidden' : 'public'} onChange={(event) => onPatch({ prizePublic: event.target.value === 'public' })}>
              <option value="public">公开：展示实时奖金池和奖品信息</option>
              <option value="hidden">不公开：只展示人数动态与倒计时</option>
            </select>
          </label>
          <label className="field"><span>每增加 1 人排队，奖金池增加（元）</span>
            <MoneyInput valueCents={Number(config.poolIncrementCents ?? 10000)} onChange={(cents) => onPatch({ poolIncrementCents: cents })} />
          </label>
          <label className="field"><span>奖金池最高金额（元）</span>
            <MoneyInput valueCents={Number(config.poolCapCents ?? 5000000)} onChange={(cents) => onPatch({ poolCapCents: cents })} />
          </label>
        </div>
        <div className="pool-note">
          <strong>奖金池展示{config.prizePublic === false ? '（不公开，前台隐藏）' : '（公开）'}</strong>
          <span>公开模式：当前轮每增加 1 位排队用户，奖金池增加 ¥{((Number(config.poolIncrementCents ?? 10000)) / 100).toFixed(2)}，最高 ¥{((Number(config.poolCapCents ?? 5000000)) / 100).toFixed(2)}；不公开模式前台不展示奖品价值和奖金池，但每天的人数累加动态、倒计时和开奖进度仍正常展示。开奖后奖金池与排队人数按新一轮重新累计。</span>
        </div>
        <PrizeEditor prizes={config.drawPool} onChange={(next) => onPatch({ drawPool: next })} max={12} title="满额抽奖奖品" />
        {commonFields}
      </>
    );
  }

  return <>{commonFields}</>;
}

function ActivityConfigGuide({ type }: { type: string }) {
  const items: Record<string, string[]> = {
    wheel: [
      'dailyLimit：每人每天免费抽奖次数（1-10）。',
      'prizes：奖池，2-8 个奖项；每个奖项含 name、shortName、emoji、type、value、weight、stock。',
      'type 可选：points（value=积分）、coupon（value=券金额，单位分）、coupon_percent（value=折扣百分比，如 90 表示 9 折）、free_shipping、physical（实物）、thanks（谢谢参与）。',
      'weight 为权重（正整数），stock 为库存，-1 表示不限量；请保证至少有一个非「谢谢参与」奖项。',
    ],
    lottery: [
      'dailyLimit：每人每天免费抽奖次数（1-10）。',
      'prizes：奖池 1-12 个奖项，字段与转盘相同（type 可选 points / coupon / coupon_percent / free_shipping / physical / thanks）。',
      'weight 为权重，stock 为库存，-1 表示不限量。',
    ],
    queue: [
      'minutesPerPerson：平均每人服务分钟数，用于估算等待时间。',
      'maxPerDay：每日最大发号量（10-100000）；luckyPositions：幸运号数组，如 [1, 6, 16]。',
      'luckyReward：幸运号奖励，type 为 coupon（value=券金额，单位分）或 points（value=积分数）。',
    ],
    referral: [
      'requireDesignatedProduct：是否要求购买指定商品（默认 true）；关闭后可不限制购买商品。minCumulativePaidCents：累计已支付金额门槛（分，默认 50000 = 500 元；0 表示不限制）。两项条件至少启用一项；同时启用时必须同时满足。',
      'qualifyingProductIds：requireDesignatedProduct=true 时至少选择一个指定商品；用户必须先购买并支付这些商品，才能获得推荐资格。',
      'requiredInvites：成功推荐的人数（默认 3）；好友必须购买指定商品，并且购买时间晚于邀请人获得资格的时间。',
      'rewardTiers：阶梯奖励数组，长度必须等于 requiredInvites；每档 {rewardType: percent|fixed, rewardPercent, fixedRewardCents}。第 N 档在第 N 位好友成功购买并支付后到账（比例按返还基数，固定金额直接发放）；全部档位到账后才获得抽奖资格。',
      'drawThreshold：本轮排队人数达到该值时开始 24 小时倒计时（默认 500）；倒计时结束本轮资格用户可抽奖一次，之后新资格用户自动进入下一轮。drawPool：满额抽奖奖品池（1-12 个奖项），字段与 lottery 的 prizes 相同。',
      'prizePublic：奖品价值/奖金池是否公开；公开时 poolIncrementCents 为每新增 1 位排队用户奖金池增加的分数，poolCapCents 为奖金池封顶（默认 100 元/人、50000 元封顶）。不公开时不展示奖品价值与奖金池。',
    ],
  };
  return (
    <div className="config-guide">
      <strong><Settings2 size={14} /> 配置提示</strong>
      <ul>{(items[type] || ['配置为 JSON 对象，保存前服务端会进行严格校验。']).map((line, index) => <li key={index}>{line}</li>)}</ul>
    </div>
  );
}

function configSummary(activity: Activity): string[] {
  const c = activity.config || {};
  if (activity.type === 'wheel' || activity.type === 'lottery') {
    return [`每日 ${c.dailyLimit || 1} 次免费抽奖`, `奖池 ${Array.isArray(c.prizes) ? c.prizes.length : 0} 个奖项`, `规则 ${Array.isArray(c.rules) ? c.rules.length : 0} 条`];
  }
  if (activity.type === 'queue') {
    return [`每日最多 ${c.maxPerDay || 100} 个号`, `幸运号 ${(c.luckyPositions || []).join('、') || '—'}`, `幸运礼 ${c.luckyReward?.title || '—'}`];
  }
  if (activity.type === 'referral') {
    const tiers = Array.isArray(c.rewardTiers) ? c.rewardTiers : [];
    const tierText = tiers.map((tier: any, index: number) => `第${index + 1}位 ${tier.rewardType === 'fixed' ? `¥${((Number(tier.fixedRewardCents) || 0) / 100).toFixed(2)}` : `${tier.rewardPercent || 0}%`}`).join(' / ');
    const gateParts: string[] = [];
    if (c.requireDesignatedProduct !== false) gateParts.push('买指定商品');
    if (Number(c.minCumulativePaidCents ?? 50000) > 0) gateParts.push(`累计实付满¥${Number(c.minCumulativePaidCents ?? 50000) / 100}`);
    return [gateParts.length ? `参与条件：${gateParts.join(' + ')}` : '参与条件待配置', `成功推荐 ${c.requiredInvites || 3} 人`, tierText || '阶梯返还待配置', `满 ${c.drawThreshold || 500} 人开始 24h 倒计时`, c.prizePublic === false ? '奖品价值不公开' : `公开奖金池 +¥${Number(c.poolIncrementCents ?? 10000) / 100}/人`];
  }
  return [];
}

interface ActivityForm {
  name: string; subtitle: string; emoji: string; type: string; status: string; sort: string; configText: string;
}

export default function AdminActivities() {
  const feed = useFetch<{ activities: Activity[]; types: AdminActivityType[]; products: Product[] }>(async () => {
    const [activitiesRes, typesRes, productsRes] = await Promise.all([
      api<{ activities: Activity[] }>('/admin/activities', { token: adminToken() }),
      api<{ types: AdminActivityType[] }>('/admin/activity-types', { token: adminToken() }),
      api<{ products: Product[] }>('/admin/products?limit=100', { token: adminToken() }),
    ]);
    return { activities: activitiesRes.activities, types: typesRes.types, products: productsRes.products || [] };
  }, []);

  const activities = feed.data?.activities || [];
  const types = feed.data?.types || [];
  const products = feed.data?.products || [];
  const typeMap = useMemo(() => Object.fromEntries(types.map((t) => [t.type, t])), [types]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Activity | null>(null);
  const [form, setForm] = useState<ActivityForm>({ name: '', subtitle: '', emoji: '🎁', type: '', status: 'paused', sort: '100', configText: '{}' });
  const [config, setConfig] = useState<Record<string, any>>({});
  const [advancedMode, setAdvancedMode] = useState(false);
  const [luckyText, setLuckyText] = useState('');
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);

  // 可视化表单使用「插件默认值 + 已保存配置」合并且保留未在表单中展示的字段；
  // 这样既能让普通运营不碰 JSON，也能在高级 JSON 模式下精确调整。
  const visualConfigFor = (type: string, raw: any) => {
    const defaults = typeMap[type]?.defaultConfig || {};
    const base = JSON.parse(JSON.stringify(defaults && typeof defaults === 'object' ? defaults : {}));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
    const merged = { ...base, ...raw };
    if (!Array.isArray(merged.rules)) merged.rules = Array.isArray(base.rules) ? base.rules : [];
    if (merged.prizes === undefined && Array.isArray(base.prizes)) merged.prizes = JSON.parse(JSON.stringify(base.prizes));
    if (merged.drawPool === undefined && Array.isArray(base.drawPool)) merged.drawPool = JSON.parse(JSON.stringify(base.drawPool));
    if (type === 'referral') {
      const requiredCount = Math.min(20, Math.max(1, Math.floor(Number(merged.requiredInvites) || 3)));
      const existingTiers = Array.isArray(merged.rewardTiers) ? merged.rewardTiers : [];
      if (existingTiers.length !== requiredCount) {
        merged.rewardTiers = Array.from({ length: requiredCount }, (_, index) => (existingTiers[index] && typeof existingTiers[index] === 'object' ? existingTiers[index] : defaultRewardTier(index)));
      }
    }
    return merged;
  };
  const luckyTextFrom = (cfg: any) => (Array.isArray(cfg?.luckyPositions) ? cfg.luckyPositions.join(', ') : '');
  const applyConfig = (type: string, raw: any) => {
    const next = visualConfigFor(type, raw);
    setConfig(next);
    setLuckyText(luckyTextFrom(next));
    return next;
  };
  const patchConfig = (patch: Record<string, any>) => setConfig((prev) => ({ ...prev, ...patch }));
  const updateLuckyText = (text: string) => {
    setLuckyText(text);
    const nums = [...new Set(text.split(/[,\s，、]+/).map((item) => Math.floor(Number(item))).filter((n) => Number.isFinite(n) && n >= 1))].sort((a, b) => a - b);
    setConfig((prev) => ({ ...prev, luckyPositions: nums }));
  };

  const openNew = () => {
    const first = types[0];
    if (!first) return;
    setEditing(null);
    setModalError('');
    const cfg = applyConfig(first.type, first.defaultConfig);
    setAdvancedMode(false);
    setForm({
      name: first.name, subtitle: `全新玩法 · ${first.name}`, emoji: first.emoji, type: first.type,
      status: 'paused', sort: '100', configText: JSON.stringify(cfg, null, 2),
    });
    setModalOpen(true);
  };

  const openEdit = (activity: Activity) => {
    setEditing(activity);
    setModalError('');
    const cfg = applyConfig(activity.type, activity.config);
    setAdvancedMode(false);
    setForm({
      name: activity.name, subtitle: activity.subtitle, emoji: activity.emoji, type: activity.type,
      status: activity.status, sort: String(activity.sort ?? 100), configText: JSON.stringify(cfg, null, 2),
    });
    setModalOpen(true);
  };

  const changeType = (type: string) => {
    const plugin = typeMap[type];
    if (!plugin) return;
    const cfg = applyConfig(type, plugin.defaultConfig);
    setAdvancedMode(false);
    setForm((prev) => ({
      ...prev, type, name: plugin.name, subtitle: `全新玩法 · ${plugin.name}`, emoji: plugin.emoji,
      configText: JSON.stringify(cfg, null, 2),
    }));
  };

  const toggleAdvancedMode = () => {
    if (!advancedMode) {
      setForm((prev) => ({ ...prev, configText: JSON.stringify(config, null, 2) }));
      setAdvancedMode(true);
      setModalError('');
      return;
    }
    try {
      const parsed = JSON.parse(form.configText);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('高级配置必须是一个 JSON 对象');
      applyConfig(form.type, parsed);
      setAdvancedMode(false);
      setModalError('');
    } catch (error: any) {
      setModalError(error?.message || 'JSON 格式不正确，请检查括号、引号与逗号后再切回可视化配置');
    }
  };

  useEffect(() => {
    if (!modalOpen) return undefined;
    const timer = window.setTimeout(() => {
      const body = document.querySelector('.modal-body');
      if (body) body.scrollTop = 0;
    }, 0);
    return () => window.clearTimeout(timer);
  }, [modalOpen, form.type]);

  const save = async () => {
    if (saving) return;
    setModalError('');
    if (!form.name.trim()) { setModalError('活动名称不能为空'); return; }
    let payloadConfig: any;
    if (advancedMode) {
      try { payloadConfig = JSON.parse(form.configText); } catch { setModalError('配置不是合法的 JSON，请检查括号、引号与逗号'); return; }
      if (!payloadConfig || typeof payloadConfig !== 'object' || Array.isArray(payloadConfig)) { setModalError('配置必须是一个 JSON 对象（以 { 开头）'); return; }
    } else {
      payloadConfig = config;
    }
    if (form.type === 'referral' && !(Array.isArray(payloadConfig.qualifyingProductIds) && payloadConfig.qualifyingProductIds.length)) {
      setModalError('请至少选择一个「指定商品」：推荐人必须先购买指定商品才能获得推荐资格');
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        await api(`/admin/activities/${editing.id}`, {
          method: 'PUT', token: adminToken(),
          body: { name: form.name.trim(), subtitle: form.subtitle.trim(), emoji: form.emoji || '🎁', status: form.status, sort: Number(form.sort) || 0, config: payloadConfig },
        });
        toast('活动配置已更新', 'success');
      } else {
        await api('/admin/activities', {
          method: 'POST', token: adminToken(),
          body: { type: form.type, name: form.name.trim(), subtitle: form.subtitle.trim(), emoji: form.emoji || '🎁', status: form.status, sort: Number(form.sort) || 0, config: payloadConfig },
        });
        toast('新活动已创建', 'success');
      }
      setModalOpen(false);
      feed.reload();
    } catch (error: any) {
      setModalError(error?.message || '保存失败，请检查配置');
    } finally {
      setSaving(false);
    }
  };

  const setStatus = async (activity: Activity, status: string) => {
    if (busyId) return;
    setBusyId(activity.id);
    try {
      await api(`/admin/activities/${activity.id}`, { method: 'PUT', token: adminToken(), body: { status } });
      toast(status === 'active' ? `「${activity.name}」已开启` : `「${activity.name}」已暂停`, 'success');
      feed.reload();
    } catch (error: any) {
      toast(error?.message || '操作失败', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const advanceQueue = async (activity: Activity) => {
    if (busyId) return;
    setBusyId(activity.id);
    try {
      const res = await api<{ served: { number: number } | null; overview: { waitingCount: number } }>(`/admin/activities/${activity.id}/queue/advance`, { method: 'POST', token: adminToken(), body: {} });
      toast(res.served ? `已叫号 #${String(res.served.number).padStart(3, '0')}，还有 ${res.overview.waitingCount} 人等待` : '当前没有等待中的号码', res.served ? 'success' : 'info');
      feed.reload();
    } catch (error: any) {
      toast(error?.message || '叫号失败', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="admin-page activities-admin-page">
      <AdminPageHeader kicker="GROWTH PLAYBOOK" title="活动中心" subtitle="在售的裂变玩法都在这里：启停活动、调整奖池与规则。活动引擎采用插件化设计，新玩法不断接入，无需重做页面。">
        <button type="button" className="btn btn-ghost" onClick={() => feed.reload()} disabled={feed.loading}>{feed.loading ? <Spinner size={15} /> : <RefreshCw size={15} />} 刷新</button>
        <button type="button" className="btn btn-primary" onClick={openNew} disabled={!types.length}><Plus size={16} /> 新建活动</button>
      </AdminPageHeader>

      <div className="plugin-strip">
        {types.map((plugin) => {
          const Icon = TYPE_ICON[plugin.type] || Megaphone;
          return (
            <div className="plugin-tile" key={plugin.type}>
              <span className="plugin-tile__icon"><Icon size={18} /></span>
              <div><strong>{plugin.name}</strong><p>{plugin.description}</p></div>
            </div>
          );
        })}
      </div>

      {feed.loading && !feed.data ? <LoadingBlock label="正在读取活动配置…" /> : feed.error ? <ErrorBlock message={feed.error} onRetry={feed.reload} /> : activities.length ? (
        <div className="activity-admin-grid">
          {activities.map((activity) => {
            const Icon = TYPE_ICON[activity.type] || Megaphone;
            const active = activity.status === 'active';
            const summary = configSummary(activity);
            return (
              <article className={`activity-admin-card ${active ? '' : 'is-inactive'}`} key={activity.id}>
                <div className="activity-admin-card__banner" style={{ background: `linear-gradient(135deg, ${activity.theme?.primary || '#FF6B4A'}, ${activity.theme?.dark || '#3B1F1A'})` }}>
                  <span className="activity-admin-card__emoji">{activity.emoji}</span>
                  <div><span className="activity-admin-card__type"><Icon size={13} /> {activity.plugin?.name || activity.type}</span><h2>{activity.name}</h2><p>{activity.subtitle}</p></div>
                  <span className={`status-pill status-pill--${active ? 'paid' : activity.status === 'paused' ? 'pending' : 'cancelled'}`}>{active ? '进行中' : activity.status === 'paused' ? '已暂停' : '已结束'}</span>
                </div>
                <div className="activity-admin-card__stats">
                  <div><span>今日参与</span><strong>{activity.stats?.todayParticipations ?? 0}<small> 人次</small></strong></div>
                  <div><span>累计参与</span><strong>{activity.stats?.totalParticipations ?? 0}<small> 人次</small></strong></div>
                  <div><span>参与用户</span><strong>{activity.stats?.uniqueParticipants ?? 0}<small> 人</small></strong></div>
                </div>
                <div className="activity-admin-card__summary">
                  {summary.map((line) => <span key={line}>{line}</span>)}
                </div>
                <div className="activity-admin-card__meta">更新于 {fmtDateTime(activity.updatedAt)} · 排序 {activity.sort}</div>
                <div className="activity-admin-card__actions">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => openEdit(activity)}><Pencil size={14} /> 编辑配置</button>
                  {activity.type === 'queue' ? (
                    <button type="button" className="btn btn-ghost btn-sm" disabled={busyId === activity.id || !active} onClick={() => advanceQueue(activity)}><BellRing size={14} /> 叫下一号</button>
                  ) : null}
                  <button type="button" className={`btn btn-sm ${active ? 'btn-ghost' : 'btn-primary'}`} disabled={busyId === activity.id} onClick={() => setStatus(activity, active ? 'paused' : 'active')}>
                    {busyId === activity.id ? <Spinner light={!active} size={14} /> : active ? <Pause size={14} /> : <Play size={14} />} {active ? '暂停活动' : '开启活动'}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <EmptyState icon={<Megaphone size={26} />} title="还没有创建活动" description="点击右上角「新建活动」，从转盘、抽奖、排队或推三返一模板开始。" action={<button type="button" className="btn btn-primary" onClick={openNew} disabled={!types.length}><Plus size={16} /> 新建活动</button>} />
      )}

      <section className="panel activity-extension-note">
        <span className="panel-kicker">EXTENSIBLE</span>
        <h2><Sparkles size={18} /> 新裂变玩法，随时接入</h2>
        <p>每种玩法都是独立的后端插件。新增玩法只需在 <code>server/src/activities/plugins/</code> 中添加一个实现 <code>validateConfig / join</code> 的模块并注册；管理后台的新建类型、H5 通用抽奖结果弹窗与配置校验会自动生效，特殊交互页面再按类型增量实现。</p>
        <button type="button" className="btn btn-ghost btn-sm" onClick={openNew} disabled={!types.length}>从现有模板新建 <ChevronRight size={14} /></button>
      </section>

      <Modal
        open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? `编辑活动 · ${editing.name}` : '新建活动'} size="xl"
        footer={(
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setModalOpen(false)}>取消</button>
            <button type="button" className="btn btn-primary" disabled={saving} onClick={save}>{saving ? <Spinner light size={16} /> : null} {editing ? '保存配置' : '创建活动'}</button>
          </>
        )}
      >
        <div className="activity-form">
          <div className="form-grid">
            <label className="field">
              <span>活动类型</span>
              <select value={form.type} disabled={Boolean(editing)} onChange={(e) => changeType(e.target.value)}>
                {types.map((t) => <option key={t.type} value={t.type}>{t.emoji} {t.name}</option>)}
              </select>
            </label>
            <label className="field"><span>状态</span><select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>{STATUS_OPTIONS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></label>
            <label className="field"><span>活动名称</span><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={60} /></label>
            <label className="field"><span>活动图标（Emoji）</span><input value={form.emoji} onChange={(e) => setForm({ ...form, emoji: e.target.value })} maxLength={8} /></label>
            <label className="field field--full"><span>活动副标题</span><input value={form.subtitle} onChange={(e) => setForm({ ...form, subtitle: e.target.value })} maxLength={120} /></label>
            <label className="field"><span>展示排序 <em>数字越小越靠前</em></span><input type="number" value={form.sort} onChange={(e) => setForm({ ...form, sort: e.target.value })} /></label>
          </div>
          <div className="config-mode-row">
            <div>
              <strong><Settings2 size={14} /> 配置方式</strong>
              <span>日常运营直接填写可视化表单即可；熟悉 JSON 的高级用户可以切换到高级模式。</span>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={toggleAdvancedMode}>
              {advancedMode ? '返回可视化配置' : '高级 JSON 模式'}
            </button>
          </div>
          {advancedMode ? (
            <>
              <div className="field config-field">
                <span>活动配置（JSON）</span>
                <textarea spellCheck={false} value={form.configText} onChange={(e) => setForm({ ...form, configText: e.target.value })} rows={16} aria-label="活动配置 JSON" />
              </div>
              <ActivityConfigGuide type={form.type} />
            </>
          ) : (
            <VisualActivityConfig
              type={form.type} config={config} products={products}
              onPatch={patchConfig} luckyText={luckyText} onLuckyTextChange={updateLuckyText}
            />
          )}
          {modalError ? <p className="form-error" role="alert">{modalError}</p> : null}
          <p className="muted-text">提示：修改配置会立即影响前台正在进行的活动，请确认奖池权重、库存与奖励金额后再保存。活动创建后不可更改类型。</p>
        </div>
      </Modal>
    </div>
  );
}
