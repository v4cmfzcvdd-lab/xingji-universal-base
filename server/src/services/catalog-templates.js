import { hashString, truncate, yuan } from '../utils/helpers.js';

export const CATEGORY_PROFILES = {
  美妆个护: {
    key: '美妆个护',
    emoji: '🧴',
    styleName: '柔光花园',
    theme: {
      primary: '#D9577A',
      accent: '#FFC7A8',
      soft: '#FFF0EB',
      dark: '#4A2433',
      gradient: ['#F7A8B8', '#FFD9C0'],
    },
    tagline: '把每天的护肤，变成一段温柔的小仪式',
    badge: '温和配方 · 日常养护',
    priceRange: [6900, 15900],
    tags: ['温和亲肤', '日常养护', '精致包装'],
    sellingPoints: [
      { icon: 'sparkles', title: '轻盈好吸收', desc: '细腻肤感，上脸不黏腻，后续叠加也不搓泥。' },
      { icon: 'leaf', title: '植萃灵感配方', desc: '从植物与自然中汲取灵感，照顾每一种肤质。' },
      { icon: 'heart', title: '每天都能坚持', desc: '把有效步骤变简单，早晚两步，轻松养成好状态。' },
    ],
    story: {
      kicker: '关于这一件好物',
      title: '认真对待肌肤的每一次呼吸',
      text: '我们相信好的护理不必复杂。恰到好处的成分、舒服的使用感和稳定的品质，才是让人愿意每天坚持的理由。',
      bullets: ['精选原料来源，批次可追溯', '避免不必要的添加，配方更克制', '人体工学包装，取用干净不浪费'],
    },
    highlights: [
      { title: '细腻质地', desc: '延展顺滑、好推开，吸收后清爽不闷。' },
      { title: '温和配方', desc: '贴近肌肤自身节律，敏感时刻也能安心使用。' },
      { title: '日常百搭', desc: '早晚皆可用，轻松融入现有护肤步骤。' },
    ],
    faq: [
      { q: '敏感肌可以使用吗？', a: '配方以温和为导向，但个体差异存在，建议首次使用前在耳后或手腕内侧做局部测试。' },
      { q: '大概多久能看到状态变化？', a: '护肤是长期功课，建议连续规律使用并配合良好作息；具体感受因人而异。' },
      { q: '发货前有什么保障？', a: '正品保障、日期新鲜，支持 7 天无理由退换（未拆封且不影响二次销售）。' },
    ],
    specLabels: { net: '净含量', skin: '适用肤质', origin: '产地', shelf: '保质期' },
    origin: '中国',
    shelf: '3 年',
    storage: '置于阴凉干燥处，避免阳光直射。',
    usage: '洁面爽肤后，取适量轻柔涂抹于面部，轻轻按摩至吸收。',
    defaultSpec: '标准装',
  },
  食品饮料: {
    key: '食品饮料',
    emoji: '🍵',
    styleName: '山野清晨',
    theme: {
      primary: '#2C8A66',
      accent: '#F0C36A',
      soft: '#F1F8EC',
      dark: '#1F3D31',
      gradient: ['#9ED8B5', '#F6E7B8'],
    },
    tagline: '配料表干净一点，味道认真一点',
    badge: '当季风味 · 独立小包装',
    priceRange: [3900, 7900],
    tags: ['配料干净', '独立包装', '办公室囤货'],
    sellingPoints: [
      { icon: 'leaf', title: '配料表简单', desc: '少一点不必要的添加，让食材本身的味道站到台前。' },
      { icon: 'coffee', title: '入口有层次', desc: '前调清爽、回味甘润，不齁不腻，越喝越顺口。' },
      { icon: 'package', title: '随身小包装', desc: '办公室、通勤包、旅行箱，随手放几袋刚刚好。' },
    ],
    story: {
      kicker: '从产地到杯中',
      title: '把山野里的好风味，装进每一天',
      text: '我们沿着产地寻找风味饱满、自然成熟的原料，用更克制的工艺保留本味。每一批都经过挑拣与品控，只为入口那一下的惊喜。',
      bullets: ['原料产地直采，减少中间周转', '独立密封包装，锁住新鲜与香气', '每批次出厂检验，日期新鲜可查'],
    },
    highlights: [
      { title: '风味饱满', desc: '入口清新、回甘自然，冷热冲泡都合适。' },
      { title: '轻负担配方', desc: '配料简短，日常饮用少一点心理负担。' },
      { title: '分享不掉渣', desc: '独立小袋，随手分享，不用称量也不用洗器具。' },
    ],
    faq: [
      { q: '怎么冲泡更好喝？', a: '建议用 85℃ 左右热水冲泡，静置 2-3 分钟后饮用；也可冷藏后做冷泡，风味更清爽。' },
      { q: '保质期和储存方式？', a: '未开封保质期见包装，建议置于阴凉干燥处，开封后请尽快饮用。' },
      { q: '适合每天喝吗？', a: '可以作为日常饮品的一部分，请根据个人体质适量饮用；特殊人群请遵医嘱。' },
    ],
    specLabels: { net: '净含量', skin: '冲泡建议', origin: '产地', shelf: '保质期' },
    origin: '中国',
    shelf: '12 个月',
    storage: '密封后置于阴凉干燥处，避免阳光直射与异味。',
    usage: '取一袋放入杯中，加入 250ml 左右热水，静置 2-3 分钟即可享用。',
    defaultSpec: '体验装',
  },
  康养产品: {
    key: '康养产品',
    emoji: '🌿',
    styleName: '东方温养',
    theme: {
      primary: '#3C7A57',
      accent: '#E7C47A',
      soft: '#F2F7EA',
      dark: '#1F3A2C',
      gradient: ['#A9D0B4', '#F0E2B5'],
    },
    tagline: '把日常养护，变成一件温柔而长久的小事',
    badge: '本草灵感 · 日常康养',
    priceRange: [3900, 19900],
    tags: ['日常康养', '温和养护', '自用送礼'],
    sellingPoints: [
      { icon: 'leaf', title: '本草灵感配方', desc: '从传统食养与草本养护中汲取灵感，温和融入每天的生活。' },
      { icon: 'heart', title: '照顾真实感受', desc: '从使用方式到触感细节，都围绕轻松坚持、舒适不负担来设计。' },
      { icon: 'award', title: '品质认真把关', desc: '原料来源清晰、批次可追溯，认真做好每一次交付。' },
    ],
    story: {
      kicker: '关于日常康养',
      title: '好好照顾自己，藏在每一天的小习惯里',
      text: '康养不是一时兴起的打卡，而是把饮食、睡眠与放松慢慢安放进日常。我们选择温和、实用的养护好物，让每一次使用都轻松自然。',
      bullets: ['甄选道地原料，来源清晰可追溯', '配方克制，少一点不必要的添加', '使用方式简单，方便融入日常生活'],
    },
    highlights: [
      { title: '温和融入日常', desc: '不复杂、好坚持，忙碌的日子里也能轻松完成。' },
      { title: '细节舒适', desc: '从触感到使用方式，照顾每一处真实体验。' },
      { title: '自用送礼皆宜', desc: '有温度的日常养护，送长辈、送朋友也体面。' },
    ],
    faq: [
      { q: '康养产品可以代替药品吗？', a: '不可以。本类目商品为日常养护、食养或放松类用品，不能替代药品或治疗；如有疾病或特殊体质，请先咨询专业医生。' },
      { q: '特殊人群可以使用吗？', a: '孕产妇、婴幼儿、慢性病患者及过敏体质人群使用前请仔细阅读说明，必要时先咨询医生。' },
      { q: '收到后如何存放？', a: '请置于阴凉干燥处保存，避免阳光直射；开封后请按包装说明尽快使用。' },
    ],
    specLabels: { net: '净含量/规格', skin: '适用建议', origin: '产地', shelf: '保质期' },
    origin: '中国',
    shelf: '12 个月',
    storage: '请置于阴凉干燥处密封保存，避免阳光直射与潮湿环境。',
    usage: '请根据商品包装说明使用；特殊人群使用前请咨询专业医生。',
    defaultSpec: '标准装',
  },
  家居生活: {
    key: '家居生活',
    emoji: '🕯️',
    styleName: '奶油原木',
    theme: {
      primary: '#9A6B4B',
      accent: '#EBCB9D',
      soft: '#FBF3E7',
      dark: '#3B2C22',
      gradient: ['#E9D3B8', '#F8EEDF'],
    },
    tagline: '让日常多一点松弛，也多一点仪式感',
    badge: '设计师款 · 质感生活',
    priceRange: [6900, 19900],
    tags: ['提升幸福感', '百搭耐看', '自用送礼'],
    sellingPoints: [
      { icon: 'home', title: '耐看的日常设计', desc: '克制的线条与温柔配色，放在哪里都不突兀。' },
      { icon: 'heart', title: '细节更懂生活', desc: '从触感、重量到使用动线，每个细节都为真实日常考虑。' },
      { icon: 'gift', title: '自用送礼都合适', desc: '有质感的包装与实用属性，送朋友也体面。' },
    ],
    story: {
      kicker: '为生活做一点减法',
      title: '好东西，是让日常变顺手的那些细节',
      text: '我们希望这件物品不是一次性的新鲜感，而是能长久陪伴的存在。材料诚实、做工扎实、设计不过时，日子就会在细节里慢慢变好。',
      bullets: ['优选耐用材质，触感温润细腻', '圆角与防滑细节，照顾每一次使用', '简约配色，轻松融入不同家居风格'],
    },
    highlights: [
      { title: '质感在线', desc: '触感细腻，摆在家里就是一处小风景。' },
      { title: '实用顺手', desc: '不只好看，更经得起每天高频使用。' },
      { title: '好打理', desc: '日常清洁省心，从容应对生活痕迹。' },
    ],
    faq: [
      { q: '尺寸与色差会很明显吗？', a: '商品为手工测量，可能存在 1-2cm 误差；拍摄受光线影响，颜色以实物为准。' },
      { q: '收到后如何清洁保养？', a: '建议使用柔软干布或微湿布擦拭，避免使用强酸强碱清洁剂与硬质刷具。' },
      { q: '支持无理由退换吗？', a: '在未使用、不影响二次销售的前提下，支持 7 天无理由退换，运费险以订单页面为准。' },
    ],
    specLabels: { net: '规格尺寸', skin: '材质', origin: '产地', shelf: '质保期' },
    origin: '中国',
    shelf: '1 年质保',
    storage: '保持通风干燥，避免长时间暴晒与潮湿环境。',
    usage: '开箱后即可直接使用，具体方式请参考随附说明卡。',
    defaultSpec: '标准款',
  },
  数码配件: {
    key: '数码配件',
    emoji: '🎧',
    styleName: '霓虹极简',
    theme: {
      primary: '#4F5BD5',
      accent: '#7CE0D3',
      soft: '#EEF1FF',
      dark: '#20234B',
      gradient: ['#AAB4FF', '#BDF5EC'],
    },
    tagline: '轻巧好用，把效率安静地装进口袋',
    badge: '轻巧随行 · 稳定连接',
    priceRange: [12900, 29900],
    tags: ['轻巧便携', '长续航', '通勤好搭子'],
    sellingPoints: [
      { icon: 'zap', title: '轻巧随行', desc: '小巧机身不占位置，通勤、出差、旅行说走就走。' },
      { icon: 'bluetooth', title: '连接更稳定', desc: '开盖即连，传输顺畅，减少等待与反复配对的烦躁。' },
      { icon: 'award', title: '体验做扎实', desc: '从续航到握持手感，每一处都围绕真实使用场景打磨。' },
    ],
    story: {
      kicker: '为移动生活而设计',
      title: '好用的数码配件，应该让你忘记它的存在',
      text: '我们不想用堆砌参数制造焦虑，而是把注意力放回每天都会遇到的细节：连接快一点、续航久一点、携带轻一点，用起来自然就顺手一点。',
      bullets: ['严选核心元器件，稳定耐用', '人体工学设计，久戴久握依然舒适', '多重安全保护，充电与使用更安心'],
    },
    highlights: [
      { title: '即连即用', desc: '减少繁琐设置，把时间留给真正重要的事。' },
      { title: '持久续航', desc: '一次充电满足多天使用，告别电量焦虑。' },
      { title: '细节手感', desc: '轻量化机身与亲肤材质，随身携带无负担。' },
    ],
    faq: [
      { q: '兼容哪些设备？', a: '支持主流蓝牙设备与常见手机、平板、电脑系统，具体功能以商品参数与设备说明为准。' },
      { q: '如何保修？', a: '本品享受 1 年质保，非人为损坏可申请维修或换新，请联系在线客服并提供订单号。' },
      { q: '可以带上飞机吗？', a: '内置电池容量符合常见航空携带标准，具体请以航空公司最新规定为准。' },
    ],
    specLabels: { net: '规格', skin: '兼容系统', origin: '产地', shelf: '质保期' },
    origin: '中国',
    shelf: '1 年质保',
    storage: '避免高温、潮湿与重压，长时间不使用时建议每 3 个月充电一次。',
    usage: '首次使用请先充电并按照说明书完成配对，即可开始使用。',
    defaultSpec: '标准版',
  },
};

export const CATEGORY_KEYS = Object.keys(CATEGORY_PROFILES);

export const KNOWN_BRANDS = ['花间集', '醒木', '山野集', '眠光', '行野', '小满', '声屿', '茶屿', '星集严选', '本草集'];

export const DEMO_BARCODES = {
  '6971234567890': {
    title: '白桃乌龙冷泡茶 12袋',
    brand: '茶屿',
    category: '食品饮料',
    priceCents: 4990,
    marketPriceCents: 6900,
    tags: ['冷泡更清爽', '白桃香气', '0糖0脂'],
  },
  '6972345678901': {
    title: '燕麦拿铁即饮咖啡 6瓶',
    brand: '醒木',
    category: '食品饮料',
    priceCents: 5990,
    marketPriceCents: 7900,
    tags: ['燕麦奶基底', '低糖配方', '即开即饮'],
  },
  '6973456789012': {
    title: '雪松木质香薰蜡烛 200g',
    brand: '眠光',
    category: '家居生活',
    priceCents: 8900,
    marketPriceCents: 12900,
    tags: ['雪松木质调', '约40小时燃烧', '助眠氛围'],
  },
  '6974567890123': {
    title: '便携折叠露营灯',
    brand: '行野',
    category: '数码配件',
    priceCents: 12900,
    marketPriceCents: 16900,
    tags: ['三档调光', '折叠收纳', '户外续航'],
  },
  '6975678901234': {
    title: '玻尿酸清润面膜 10片',
    brand: '花间集',
    category: '美妆个护',
    priceCents: 6990,
    marketPriceCents: 9900,
    tags: ['密集补水', '轻薄服帖', '急救好物'],
  },
};

const FALLBACK_TITLE = 'AI 甄选好物（请补充标题）';

export function getCategoryProfile(category) {
  return CATEGORY_PROFILES[category] || CATEGORY_PROFILES['家居生活'];
}

export function normalizeCategory(category) {
  const text = String(category || '').trim();
  if (CATEGORY_PROFILES[text]) return text;
  return inferCategory(text);
}

export function inferCategory(text) {
  const value = String(text || '');
  const rules = [
    ['美妆个护', /精华|面霜|乳液|洁面|洗面|面膜|口红|唇|眼霜|防晒|粉底|香氛|香水|护肤|身体乳|护手|洗发|护发|卸妆|玻尿酸|烟酰胺|视黄醇|彩妆/i],
    ['食品饮料', /咖啡|茶|坚果|零食|饼|糖|巧克力|燕麦|牛奶|酸奶|饮|果汁|果干|肉脯|拉面|麦片|蜂蜜|代餐|冷萃|拿铁|乌龙|果茶/i],
    ['数码配件', /耳机|蓝牙|充电|数据线|充电宝|键盘|鼠标|音箱|手机壳|平板|电脑|摄像头|麦克风|支架|智能|数码|露营灯|手环|手表/i],
    ['家居生活', /枕|床|杯|壶|灯|香薰|蜡烛|收纳|毛巾|浴巾|四件套|被子|沙发|桌|椅|餐具|锅|碗|地垫|衣架|加湿|风扇|家居|保温/i],
  ];
  for (const [category, pattern] of rules) {
    if (pattern.test(value)) return category;
  }
  return '家居生活';
}

export function extractSpec(text) {
  const value = String(text || '');
  const match = value.match(/(\d+(?:\.\d+)?)\s*(ml|mL|ML|g|kg|L|l|片|条|袋|瓶|罐|支|只|件|包|盒|枚|粒|抽|双|套|个|mAh|寸|W)(装)?/);
  if (!match) return '';
  return match[0].replace(/\s+/g, '');
}

export function extractBrand(title) {
  const hint = String(title || '').trim();
  for (const brand of KNOWN_BRANDS) {
    if (hint === brand) return { brand, title: '' };
    if (hint.startsWith(`${brand} `) || hint.startsWith(`${brand}·`) || hint.startsWith(`${brand}-`)) {
      return { brand, title: hint.slice(brand.length).replace(/^[\s·\-]+/, '').trim() };
    }
  }
  return { brand: '', title: hint };
}

function priceFor(category, seed) {
  const [min, max] = getCategoryProfile(category).priceRange;
  const raw = min + (hashString(seed) % Math.max(1, max - min + 1));
  const priceCents = Math.max(1990, Math.floor(raw / 1000) * 1000 + 900);
  const marketPriceCents = Math.round((priceCents * 1.32) / 100) * 100;
  return { priceCents, marketPriceCents };
}

export function normalizePrice(cents, fallback = 0) {
  const n = Math.round(Number(cents) || 0);
  if (n <= 0) return fallback;
  return Math.max(100, Math.min(99999900, n));
}

export function buildDetailDesign(product) {
  const profile = getCategoryProfile(product.category);
  const {
    title, subtitle, brand, spec = profile.defaultSpec, description, priceCents = 0,
  } = product;
  const labels = profile.specLabels;
  return {
    version: 1,
    styleName: profile.styleName,
    theme: profile.theme,
    hero: {
      badge: profile.badge,
      title,
      subtitle: subtitle || profile.tagline,
      highlight: priceCents ? `到手价 ¥${yuan(priceCents)}` : '限时好价',
      ctaText: '立即带回家',
    },
    sellingPoints: profile.sellingPoints,
    sections: [
      {
        type: 'imageText',
        kicker: profile.story.kicker,
        title: profile.story.title,
        text: description || profile.story.text,
        bullets: profile.story.bullets,
      },
      {
        type: 'highlights',
        title: '每一处，都刚刚好',
        items: profile.highlights,
      },
      {
        type: 'specs',
        title: '产品参数',
        items: [
          { label: '品牌', value: brand || '星集严选' },
          { label: '品名', value: title },
          { label: labels.net, value: spec || profile.defaultSpec },
          { label: labels.skin, value: labels.skin === '适用肤质' ? '多种肤质适用' : labels.skin === '冲泡建议' ? profile.usage : labels.skin === '材质' ? '优选耐用材质' : labels.skin === '兼容系统' ? 'iOS / Android / Windows' : '详见包装说明' },
          { label: labels.origin, value: profile.origin },
          { label: labels.shelf, value: profile.shelf },
          { label: '储存方式', value: profile.storage },
          { label: '使用方式', value: profile.usage },
        ],
      },
      {
        type: 'quote',
        text: `把「${truncate(title, 18)}」带回家，给日常多一点恰到好处的认真。`,
        caption: `${brand || '星集严选'} · ${profile.tagline}`,
      },
      {
        type: 'faq',
        title: '购买前你可能想知道',
        items: profile.faq,
      },
    ],
    guarantee: ['正品保障', '7 天无理由退换', '48 小时内发货', '专属客服'],
    footerNote: '本页由 AI 辅助生成初稿，已由星集优选运营团队审核。',
  };
}

/**
 * 本地智能引擎：不依赖外部大模型，用规则 + 模板生成一份可编辑的商品草稿。
 * 当配置了 AI_API_KEY 时，外部大模型会在此基础上做增强。
 */
export function buildLocalDraft(input = {}) {
  const hintName = String(input.hintName || '').trim();
  const barcode = String(input.barcode || '').trim();
  const catalogHit = input.demoCatalog || null;
  let titleSeed = hintName;
  let brandOverride = input.brand || '';
  if (!titleSeed && catalogHit) {
    titleSeed = catalogHit.title;
    brandOverride = brandOverride || catalogHit.brand || '';
  }
  const extractedBrand = extractBrand(titleSeed);
  if (!brandOverride && extractedBrand.brand) brandOverride = extractedBrand.brand;
  if (extractedBrand.brand && extractedBrand.title) titleSeed = extractedBrand.title;

  const cleanHint = titleSeed
    .replace(/^(请帮我|帮我|上架|新增|添加|发布|创建|录入)\s*/g, '')
    .replace(/[，,。]?\s*(价格|售价|定价|库存)\s*[:：]?\s*\d+(?:\.\d+)?\s*(元|块)?/g, '')
    .trim();
  let title = cleanHint || (catalogHit?.title || FALLBACK_TITLE);
  title = truncate(title, 60);

  const category = input.category && CATEGORY_PROFILES[input.category]
    ? input.category
    : (catalogHit?.category || inferCategory(`${cleanHint} ${input.note || ''}`));
  const profile = getCategoryProfile(category);
  const seed = `${title}|${barcode}`;
  const estimate = priceFor(category, seed);
  const costCents = Math.round((estimate.priceCents * 0.4) / 100) * 100;
  const spec = input.spec || extractSpec(cleanHint) || profile.defaultSpec;

  const defaultSubtitle = `${brandOverride || '星集严选'} · ${profile.tagline}`;
  const subtitle = input.subtitle || defaultSubtitle;
  const description = input.description
    || `${title}，${profile.tagline}。${profile.story.text}`;

  const draft = {
    title,
    subtitle,
    brand: brandOverride || '星集严选',
    category,
    spec,
    description,
    priceCents: normalizePrice(input.priceCents, catalogHit?.priceCents || estimate.priceCents),
    marketPriceCents: normalizePrice(input.marketPriceCents, catalogHit?.marketPriceCents || estimate.marketPriceCents),
    costCents: normalizePrice(input.costCents, costCents),
    stock: Number.isFinite(Number(input.stock)) ? Math.max(0, Number(input.stock)) : 60,
    tags: input.tags || catalogHit?.tags || profile.tags,
    image: input.image || '',
    barcode,
    note: input.note || '',
    detailDesign: null,
    confidence: catalogHit ? 0.94 : (cleanHint ? 0.82 : 0.42),
    warnings: [],
  };
  draft.detailDesign = buildDetailDesign(draft);
  return draft;
}

export function buildLocalListingMeta({ provider = 'local-rules', model = null, confidence = 0.8, warnings = [], barcode = '' }) {
  return {
    provider,
    model,
    confidence,
    warnings,
    barcode,
    generatedAt: new Date().toISOString(),
    reviewRequired: true,
  };
}
