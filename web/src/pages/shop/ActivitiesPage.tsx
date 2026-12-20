import { Link } from 'react-router-dom';
import { ArrowRight, Sparkles, Gift, Clock3, Users, Ticket, Rocket } from 'lucide-react';
import { api } from '../../lib/api';
import { useFetch } from '../../lib/hooks';
import type { Activity } from '../../lib/types';
import { EmptyState, ErrorBlock, LoadingBlock } from '../../components/ui';

function highlight(activity: Activity): { label: string; value: string }[] {
  const c = activity.config || {};
  if (activity.type === 'wheel' || activity.type === 'lottery') {
    const rewards = (c.prizes || []).filter((p: any) => p.type !== 'thanks').slice(0, 3).map((p: any) => p.shortName || p.name);
    return [
      { label: '每日机会', value: `${c.dailyLimit || 1} 次` },
      { label: '奖池数量', value: `${(c.prizes || []).length} 档` },
      { label: '热门好礼', value: rewards.slice(0, 2).join(' / ') || '好礼' },
    ];
  }
  if (activity.type === 'queue') {
    return [
      { label: '每日取号', value: `${c.maxPerDay || 100} 个` },
      { label: '幸运号码', value: (c.luckyPositions || []).slice(0, 4).map((n: number) => `#${n}`).join(' ') },
      { label: '幸运好礼', value: c.luckyReward?.title || '专属好礼' },
    ];
  }
  if (activity.type === 'referral') {
    const tiers = Array.isArray(c.rewardTiers) ? c.rewardTiers : [];
    const tierText = tiers.slice(0, 4).map((tier: any) => (tier.rewardType === 'fixed'
      ? `¥${(Number(tier.fixedRewardCents || 0) / 100).toFixed(0)}`
      : `${tier.rewardPercent}%`)).join('/');
    return [
      { label: '邀请人数', value: `${c.requiredInvites || 3} 位好友` },
      { label: '阶梯返还', value: tierText || '按邀请档位返还' },
      { label: '满额抽奖', value: `满 ${c.drawThreshold || 500} 人后 24h 倒计时` },
    ];
  }
  return [];
}

const TYPE_ICONS: Record<string, typeof Gift> = { wheel: Ticket, lottery: Gift, queue: Clock3, referral: Users };

export default function ActivitiesPage() {
  const feed = useFetch<{ activities: Activity[] }>(() => api('/activities'), []);
  const activities = feed.data?.activities || [];

  return (
    <div className="activities-page shop-subpage">
      <div className="subpage-hero subpage-hero--activities">
        <p className="section-kicker">PLAY & SAVE</p>
        <h1>活动中心</h1>
        <p>抽奖、排队、转盘、推三返一……<br />会玩的人，总能把好物买得更划算。</p>
        <span className="subpage-hero__chip"><Sparkles size={14} /> 新玩法持续上新中</span>
      </div>
      <div className="subpage-body">
        {feed.loading ? <LoadingBlock label="正在布置活动会场…" /> : feed.error ? <ErrorBlock message={feed.error} onRetry={feed.reload} /> : activities.length ? (
          <div className="activity-cards">
            {activities.map((activity, index) => {
              const Icon = TYPE_ICONS[activity.type] || Gift;
              const rows = highlight(activity);
              const style = { background: `linear-gradient(140deg, ${activity.theme?.primary || '#FF6B4A'} 0%, ${activity.theme?.dark || '#3B1F1A'} 100%)` };
              return (
                <Link to={`/activity/${activity.id}`} key={activity.id} className="activity-card" style={{ ...style, animationDelay: `${index * 70}ms` }}>
                  <div className="activity-card__noise" aria-hidden="true" />
                  <div className="activity-card__head">
                    <span className="activity-card__emoji">{activity.emoji}</span>
                    <span className="activity-card__type"><Icon size={14} /> {activity.plugin?.name || '限时活动'}</span>
                  </div>
                  <div className="activity-card__copy">
                    <h2>{activity.name}</h2>
                    <p>{activity.subtitle}</p>
                  </div>
                  {rows.length ? (
                    <div className="activity-card__rows">
                      {rows.map((row) => (
                        <div key={row.label}><span>{row.label}</span><strong>{row.value}</strong></div>
                      ))}
                    </div>
                  ) : null}
                  <div className="activity-card__foot">
                    <span className="activity-card__live"><i /> 进行中</span>
                    <span className="activity-card__go">立即参与 <ArrowRight size={16} /></span>
                  </div>
                </Link>
              );
            })}
          </div>
        ) : (
          <EmptyState icon={<Gift size={26} />} title="活动正在筹备中" description="AI 店长正在准备新的玩法，稍后再来看看吧。" />
        )}
        <div className="coming-soon">
          <Rocket size={20} />
          <div>
            <strong>更多裂变玩法正在路上</strong>
            <p>邀请好友一起参与，玩法与奖励以活动详情页展示为准。</p>
          </div>
        </div>
        <p className="shop-footnote">活动奖励发放后可在「我的」中查看；实物奖品由客服联系寄出</p>
      </div>
    </div>
  );
}
