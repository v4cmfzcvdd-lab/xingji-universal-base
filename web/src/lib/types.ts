export type Role = 'member' | 'owner' | 'admin' | 'operator' | 'demo';

export interface User {
  id: number;
  name: string;
  avatar?: string;
  role: Role;
  inviteCode: string;
  points: number;
  walletCents: number;
  referredBy: number | null;
  firstPaidAt: string | null;
  createdAt: string;
  username?: string;
  phone?: string;
  source?: string;
}

export interface Meta {
  brand: { name: string; english: string; slogan: string };
  version: string;
  env: string;
  paymentMode: string;
  payment: { configured: boolean; channels: { mini: boolean; h5: boolean } };
  auth: {
    h5: { provider: string; configured: boolean; guestAccess?: boolean };
    mini: { provider: string; configured: boolean };
    testGuest: boolean;
  };
  shipping: { feeCents: number; freeThresholdCents: number };
  pointsPerYuan: number;
  features: {
    aiMode: 'openai-compatible' | 'local-rules' | 'unavailable';
    aiVision: boolean;
    priceComparison: boolean;
    priceSource: string;
    wecomSend: boolean;
    wecomCallback: boolean;
    botRelay: boolean;
    webhook: boolean;
    releaseMode: string;
  };
  releaseMode: string;
}

export interface SellingPoint { icon: string; title: string; desc: string }

export type DetailSection =
  | { type: 'imageText'; kicker?: string; title: string; text: string; bullets?: string[] }
  | { type: 'highlights'; title: string; items: { title: string; desc: string }[] }
  | { type: 'specs'; title: string; items: { label: string; value: string }[] }
  | { type: 'quote'; text: string; caption?: string }
  | { type: 'faq'; title: string; items: { q: string; a: string }[] }
  | { type: 'image'; title?: string; image: string; caption?: string };

export interface DetailDesign {
  version?: number;
  styleName?: string;
  theme?: { primary: string; accent: string; soft: string; dark: string; gradient?: string[] };
  hero?: { badge?: string; title?: string; subtitle?: string; highlight?: string; ctaText?: string };
  sellingPoints?: SellingPoint[];
  sections?: DetailSection[];
  guarantee?: string[];
  footerNote?: string;
}

export interface PriceQuote {
  platform: string;
  platformKey?: string;
  shopName: string;
  brand?: string;
  title?: string;
  model?: string;
  spec?: string;
  barcode?: string;
  priceCents: number;
  shippingCents: number;
  rating: number;
  sales: number;
  url: string;
  dataSource: string;
  isLowest?: boolean;
}

export interface Comparison {
  source: string;
  sourceLabel?: string;
  generatedAt: string;
  keyword: string;
  query?: { title: string; brand?: string; model?: string; spec?: string; barcode?: string };
  matchPolicy?: string;
  match?: { policy: string; rejectedCount: number; acceptedCount: number };
  quotes: PriceQuote[];
  summary: {
    lowestCents: number; highestCents: number; averageCents: number; medianCents: number;
    suggestedPriceCents: number; platformCount: number; spreadPct: number;
  };
  disclaimer: string;
}

export interface AiMeta {
  provider: string;
  model?: string | null;
  confidence: number;
  warnings: string[];
  generatedAt: string;
  reviewRequired: boolean;
  barcode?: string;
  imageSource?: string;
}

export interface Product {
  id: number;
  sku: string;
  title: string;
  subtitle: string;
  brand: string;
  category: string;
  spec: string;
  description: string;
  image: string;
  images?: string[];
  priceCents: number;
  marketPriceCents: number;
  stock: number;
  sales: number;
  status: string;
  tags: string[];
  barcode?: string;
  costCents?: number;
  detailDesign?: DetailDesign | null;
  aiMeta?: AiMeta | null;
  comparison?: Comparison | null;
  marketSummary?: { lowestCents: number; highestCents: number; platformCount: number; source: string };
  related?: Product[];
  createdAt: string;
  updatedAt: string;
}

export interface Category { key: string; count: number; emoji: string; tagline: string }

export interface ProductsResponse { products: Product[]; categories: Category[]; total: number }

export interface Coupon {
  id: number;
  title: string;
  kind: 'amount' | 'percent' | 'free_shipping';
  amountCents: number;
  discountPercent: number | null;
  minSpendCents: number;
  code: string;
  status: 'unused' | 'used' | 'expired';
  source?: string;
  expiresAt: string;
  createdAt: string;
  usedAt?: string | null;
}

export interface Prize {
  id: string;
  name: string;
  shortName?: string;
  emoji: string;
  type: string;
  value: number;
  weight: number;
  stock: number;
}

export interface ActivityPluginBrief { type: string; name: string; emoji: string; description: string }

export interface Activity {
  id: number;
  type: string;
  name: string;
  subtitle: string;
  emoji: string;
  status: string;
  config: Record<string, any>;
  theme: { primary: string; accent: string; soft: string; dark: string };
  sort: number;
  startsAt?: string | null;
  endsAt?: string | null;
  createdAt: string;
  updatedAt: string;
  plugin?: ActivityPluginBrief | null;
  stats?: ActivityStats;
}

export interface ActivityStats {
  totalParticipations: number;
  uniqueParticipants: number;
  todayParticipations: number;
  todayParticipants: number;
}

export interface QueueMine {
  id: number; number: number; status: string; position: number; aheadCount: number;
  estimatedWaitMinutes: number; reward: any; joinedAt: string; servedAt?: string | null;
}

export interface QueueOverview {
  date: string; currentServing: number | null; waitingCount: number; servedCount: number;
  totalIssued: number; mine: QueueMine | null; nextNumber: number;
}

export interface ReferralQualifyingProduct {
  id: number; title: string; image: string; priceCents: number; stock: number; status: string;
}

export interface ReferralQueueDay { date: string; added: number; cumulative: number }

export interface ReferralQueueSummary {
  roundNo: number; participants: number; threshold: number; remaining: number;
  thresholdReached: boolean; thresholdReachedAt: string | null;
  drawAt: string | null; drawDue: boolean; drawnCount: number;
  prizePublic: boolean; poolCents: number | null; poolIncrementCents: number | null;
  poolCapCents: number | null; poolReachedCap: boolean;
  timeline: ReferralQueueDay[];
}

export interface ReferralProgress {
  requiredInvites: number; qualifiedInvites: number; invitedCount: number; cycleProgress: number;
  rewardTiers: { rewardType: 'percent' | 'fixed'; rewardPercent: number; fixedRewardCents: number }[];
  paidTiers: number[];
  requireDesignatedProduct: boolean; minCumulativePaidCents: number; cumulativePaidCents: number;
  qualifyingProductIds: number[]; qualifyingProducts: ReferralQualifyingProduct[];
  hasPurchaseQualification: boolean; qualifyingOrderId: number | null; qualifyingAmountCents: number; qualifiedAt: string | null;
  rewarded: boolean; rewardCents: number; rewardedAt: string | null;
  lotteryEligible: boolean; lotteryEligibleAt: string | null;
  drawThreshold: number; eligibleParticipants: number; drawOpen: boolean; remainingForDraw: number;
  drawAt: string | null; queueDrawAt: string | null;
  myQueue: ReferralQueueSummary | null; queue: ReferralQueueSummary | null;
  queueRoundNo: number | null; currentQueueRoundNo: number | null;
  queueTimeline: ReferralQueueDay[];
  prizePublic: boolean; poolCents: number | null; poolIncrementCents: number | null;
  poolCapCents: number | null; poolReachedCap: boolean;
  drawPool: { id: string; name: string; emoji: string; type: string; value: number }[] | null;
  lotteryDrawn: boolean; lotteryDraw: any | null;
  walletCents: number;
  invitedFriends: { id: number; name: string; joinedAt: string; qualified: boolean; qualifiedAt?: string | null; counted?: boolean }[];
  rewards: { id: number; cycle: number; title: string; amountCents: number; createdAt: string }[];
}

export interface ActivityView extends Activity {
  state: {
    dailyUsed: number; bonusSpins: number; freeSpins: number; availableSpins: number;
    baseDailyLimit: number; dailyLimitExhausted: boolean; queue: QueueOverview | null; referral: ReferralProgress | null;
  };
  myEvents: { id: number; kind: string; result: any; createdAt: string }[];
  wheelImageUrl?: string | null;
}

export interface DrawResult {
  prize: { id: string; name: string; emoji: string; type: string; value: number; shortName?: string };
  prizeIndex: number;
  reward: {
    prizeId?: string; prizeName?: string; emoji?: string; type?: string; value?: number; title?: string;
    delivered?: boolean; label?: string; message?: string; couponId?: number; pendingShipment?: boolean;
  };
  usedBonusSpin?: boolean;
  message: string; title: string; label: string; emoji: string; type: string;
}

export interface JoinResponse {
  ok: boolean;
  result: any;
  activity: ActivityView;
  user?: { points: number; walletCents: number };
}

export interface OrderItem { productId: number; title: string; image: string; priceCents: number; qty: number }

export interface Order {
  id: number;
  orderNo: string;
  userId: number;
  items: OrderItem[];
  subtotalCents: number;
  discountCents: number;
  shippingCents: number;
  totalCents: number;
  status: 'pending' | 'paid' | 'cancelled' | 'refunded';
  payMode: string;
  couponId: number | null;
  receiver: { name: string; phone: string; address: string };
  remark: string;
  createdAt: string;
  paidAt: string | null;
  updatedAt: string;
  userName?: string | null;
  userPhone?: string | null;
}

export interface CartItem {
  productId: number;
  title: string;
  image: string;
  priceCents: number;
  qty: number;
  stock?: number;
}

export interface AdminActivityType {
  type: string; name: string; emoji: string; description: string;
  defaultTheme: { primary: string; accent: string; soft: string; dark: string };
  defaultConfig: Record<string, any>;
}

export interface Insight { tone: string; title: string; detail: string }

export interface DashboardData {
  metrics: {
    dayKey: string;
    today: {
      orders: number; gmvCents: number; discountCents: number; buyers: number; visitors: number;
      newMembers: number; activityParticipations: number; referralRewards: number; refundCents: number;
    };
    yesterday: { orders: number; gmvCents: number; buyers: number; visitors: number; activityParticipations: number };
    totals: {
      gmvCents: number; paidOrders: number; paidBuyers: number;
      members: number; pendingOrders: number; activeActivities: number; totalActivities: number;
      products: number; lowStock: number; outOfStock: number; pendingShipments: number;
    };
    changes: { gmvPct: number | null; ordersPct: number | null; visitorsPct: number | null };
    range: { start: string; end: string };
  };
  trend: { date: string; label: string; gmvCents: number; orders: number }[];
  insights: Insight[];
  recentOrders: Order[];
  lowStock: { id: number; title: string; stock: number; image: string; priceCents: number; sales: number }[];
  topActivities: Activity[];
  latestReport: { id: number; score: number; severity: string; summary: string; createdAt: string } | null;
  generatedAt: string;
  watchdog?: WatchdogSnapshot;
  schedule?: { timezone: string; jobs: Record<string, ScheduleJob> };
  notifications?: NotificationItem[];
  mode?: { env: string; aiConfigured: boolean };
}

export interface SecurityCheck {
  id: string; title: string; status: 'pass' | 'warn' | 'fail' | 'info'; severity: string; detail: string;
  data?: any;
}

export interface SecurityReport {
  id: number; score: number; severity: string; summary: string; checks: SecurityCheck[];
  findings: SecurityCheck[]; metrics?: any; triggerSource: string; createdAt: string;
}

export interface WatchdogSnapshot {
  running: boolean; status: string; startedAt: string | null; lastCheckAt: string | null;
  intervalMs: number; eventLoopLagMs: number; consecutiveRequired: number; cooldownMs: number;
  thresholds: Record<string, number>;
  metrics: any;
  violations: { rule: string; severity: string; title: string; value: number; threshold: number; detail: string }[];
  openAlerts: { ruleKey: string; alertId: number; severity: string; lastNotifiedAt?: number }[];
}

export interface AlertItem {
  id: number; severity: string; ruleKey?: string; title: string; detail: string; source: string;
  status: string; createdAt: string; resolvedAt?: string | null;
}

export interface ScheduleJob {
  key: string; label: string; time: string; nextRunAt: string | null; nextRunAtShanghai?: string | null;
  lastRunAt: string | null; lastStatus: string | null; lastError: string | null; lastSummary?: any;
}

export interface NotificationItem {
  id: number; channel: string; recipient?: string; kind: string; title: string; content: string;
  status: string; error?: string | null; createdAt: string;
}

export interface OpsStatus {
  latestReport: SecurityReport | null;
  reports: SecurityReport[];
  watchdog: WatchdogSnapshot;
  alerts: AlertItem[];
  openAlerts: AlertItem[];
  backup: { name: string; mtime: number; size: number } | null;
  notifications: NotificationItem[];
  jobs: Record<string, ScheduleJob>;
  externalWatchdog: { script: string; description: string };
  release: any;
  mode: { env: string; aiConfigured: boolean; wecomSend: boolean; webhook: boolean };
}

export interface BotConnectionSnapshot {
  enabled: boolean;
  botId: string | null;
  wsUrl: string;
  status: string;
  authenticated: boolean;
  wsConnected: boolean;
  startedAt: string | null;
  authenticatedAt: string | null;
  lastMessageAt: string | null;
  lastInboundFrom: string | null;
  messagesHandled: number;
  lastError: string | null;
}

export interface BotPendingIdentity {
  channel: string;
  channelName: string;
  externalId: string;
  userId: string | null;
  chatType: string | null;
  lastText: string;
  messageCount: number;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface WechatClawbotLogin {
  status: string; message?: string; qrcodeUrl?: string; startedAt?: number; expiresAt?: number;
  adminUserId?: number; adminName?: string; currentBaseUrl?: string; completedAt?: string; generation?: number;
}

export interface BotStatus {
  channels: {
    wecomBotLongConnection: boolean;
    wecomBotUrlCallback: boolean;
    wecomBot: boolean;
    wecomCallback: boolean;
    wecomSend: boolean;
    relay: boolean;
    wechatClawbot: boolean;
    webhook: boolean;
    aiChat: boolean;
  };
  wecomBot: {
    mode: string;
    configured: boolean;
    longConnection: BotConnectionSnapshot;
    urlCallbackPath: string;
    ownerUserIdConfigured: boolean;
    ownerOpenUserIdConfigured: boolean;
    helperAppConfigured: boolean;
  };
  wechatClawbot: {
    connected: boolean; botId: string | null; userId: string | null;
    adminUserId: number | null; adminName: string | null; connectedAt: string | null;
    login: WechatClawbotLogin | null;
  };
  relayOwnerConfigured: boolean;
  opsAgent: { configured: boolean; model: string; toolCount: number };
  pendingIdentities: BotPendingIdentity[];
  bindings: { channel: string; externalId: string; userId: number; name: string; role: string; username?: string | null; createdAt: string }[];
  recentNotifications: NotificationItem[];
  publicBaseUrl: string | null;
  simulatorAvailable: boolean;
  webhookHint: string;
}

export interface ReleaseInfo {
  mode: string; autoApprove: boolean;
  wechatCi: {
    appIdConfigured: boolean; privateKeyConfigured: boolean; privateKeyExists: boolean;
    projectPath: string; projectPathValid: boolean; ciInstalled: boolean;
  };
  qrTtlMinutes: number; publicBaseUrl: string | null;
}

export interface ReleaseJob {
  id: number; version: string; note: string; status: string; stage: string; expiresAt: string;
  previewUrl?: string | null; logs: { at: string; level: string; message: string }[]; result: any;
  requestedBy: number; requestedByName?: string | null; confirmedBy?: number | null; confirmedByName?: string | null;
  createdAt: string; confirmedAt?: string | null; updatedAt: string; finishedAt?: string | null;
  mode: string; expired: boolean;
}

export interface AiDraft {
  title: string; subtitle: string; brand: string; category: string; spec: string; description: string;
  priceCents: number; marketPriceCents: number; costCents: number; stock: number;
  tags: string[]; image: string; images?: string[]; barcode?: string; note?: string;
  detailDesign: DetailDesign; confidence: number; warnings: string[]; aiMeta: AiMeta;
  existingProduct?: { id: number; title: string; status: string } | null;
}
