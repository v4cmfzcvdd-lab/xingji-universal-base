import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Link } from 'react-router-dom';
import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import {
  ScanLine, ImagePlus, Sparkles, RefreshCw, Check, ExternalLink, AlertTriangle, Info, X, Camera,
  ArrowRight, PackageCheck, ChevronRight, Wand2, Upload, FlaskConical,
} from 'lucide-react';
import { adminToken, api, assetUrl } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { toast } from '../../lib/toast';
import { centsToYuanInput, fmtDateTime, fmtMoney, yuanToCents } from '../../lib/format';
import type { AiDraft, Comparison, Product } from '../../lib/types';
import AdminPageHeader from '../../components/AdminPageHeader';
import { Modal, Spinner } from '../../components/ui';
import { DetailDesignView } from '../../components/DetailDesignView';

const CATEGORIES = [
  { key: '美妆个护', emoji: '🧴' }, { key: '食品饮料', emoji: '🍵' }, { key: '家居生活', emoji: '🕯️' }, { key: '数码配件', emoji: '🎧' }, { key: '康养产品', emoji: '🌿' },
];

const SAMPLE_BARCODES = [
  { code: '6971234567890', label: '白桃乌龙冷泡茶', emoji: '🍑', hint: '白桃乌龙冷泡茶 12袋' },
  { code: '6972345678901', label: '燕麦拿铁即饮咖啡', emoji: '☕', hint: '燕麦拿铁即饮咖啡 6瓶' },
  { code: '6973456789012', label: '雪松木质香薰蜡烛', emoji: '🕯️', hint: '雪松木质香薰蜡烛 200g' },
  { code: '6902345678901', label: '晨间冷萃黑咖啡（已有商品）', emoji: '📦', hint: '' },
];

const EMPTY_FORM = {
  title: '', subtitle: '', brand: '', category: '食品饮料', spec: '', priceYuan: '', marketYuan: '', stock: '60', tags: '', description: '',
};

interface EditorForm {
  title: string; subtitle: string; brand: string; category: string; spec: string;
  priceYuan: string; marketYuan: string; stock: string; tags: string; description: string;
}

function ScannerModal({ open, onClose, onDetected }: { open: boolean; onClose: () => void; onDetected: (text: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const detectedRef = useRef(onDetected);
  const closeRef = useRef(onClose);
  detectedRef.current = onDetected;
  closeRef.current = onClose;
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setError('');
    setStarting(true);
    const reader = new BrowserMultiFormatReader();
    const timer = window.setTimeout(() => {
      if (!videoRef.current) { setError('摄像头尚未准备好，请关闭后重试，或手动输入条码。'); setStarting(false); return; }
      reader.decodeFromVideoDevice(undefined, videoRef.current, (result, _err, controls) => {
        if (controls) controlsRef.current = controls;
        if (result && !cancelled) {
          const text = result.getText();
          try { controls.stop(); } catch { /* ignore */ }
          detectedRef.current(text);
          closeRef.current();
        }
      }).then((controls) => {
        if (cancelled) { try { controls.stop(); } catch { /* ignore */ } return; }
        controlsRef.current = controls;
        setStarting(false);
      }).catch((err: any) => {
        if (cancelled) return;
        setStarting(false);
        const name = err?.name || '';
        if (name === 'NotAllowedError' || /permission|denied/i.test(String(err?.message || ''))) {
          setError('无法访问摄像头：请在浏览器地址栏允许摄像头权限后重试。也可以关闭本窗口，手动输入或使用下方示例条码。');
        } else if (name === 'NotFoundException' || /no camera|devices? not found|Requested device not found/i.test(String(err?.message || ''))) {
          setError('没有检测到可用摄像头。请使用带摄像头的手机扫码，或手动输入 / 使用示例条码。');
        } else {
          setError(`无法启动扫码：${err?.message || '未知错误'}。可以关闭窗口后手动输入条码。`);
        }
      });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      try { controlsRef.current?.stop(); } catch { /* ignore */ }
      controlsRef.current = null;
    };
  }, [open]);

  return (
    <Modal open={open} onClose={onClose} title="扫描商品条码 / 二维码" size="md">
      <div className="scanner-box">
        <video ref={videoRef} className="scanner-video" muted playsInline aria-label="摄像头画面" />
        <div className="scanner-frame" aria-hidden="true"><i /><i /><i /><i /></div>
        {starting && !error ? <div className="scanner-state"><Spinner light size={22} /> 正在启动摄像头…</div> : null}
        {error ? <div className="scanner-error"><AlertTriangle size={22} /><p>{error}</p></div> : null}
      </div>
      <p className="scanner-tip"><Info size={14} /> 将商品条码或二维码对准取景框，识别成功后会自动填入条码并关闭窗口。摄像头仅在本地识别，不会上传视频。</p>
    </Modal>
  );
}

export default function AdminListing() {
  const { meta } = useAuth();
  const aiVision = Boolean(meta?.features?.aiVision);
  const [barcode, setBarcode] = useState('');
  const [hintName, setHintName] = useState('');
  const [note, setNote] = useState('');
  const [withComparison, setWithComparison] = useState(true);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState('');
  const [scanOpen, setScanOpen] = useState(false);
  const [draftLoading, setDraftLoading] = useState(false);
  const [captureError, setCaptureError] = useState('');
  const [decodingImage, setDecodingImage] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [draft, setDraft] = useState<AiDraft | null>(null);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [form, setForm] = useState<EditorForm>(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState<'published' | 'draft' | null>(null);
  const [recomparing, setRecomparing] = useState(false);
  const [published, setPublished] = useState<{ id: number; title: string; status: string } | null>(null);

  useEffect(() => () => { if (imagePreview) URL.revokeObjectURL(imagePreview); }, [imagePreview]);

  const updateForm = (key: keyof EditorForm, value: string) => setForm((prev) => ({ ...prev, [key]: value }));

  const applyDraft = (nextDraft: AiDraft, nextComparison: Comparison | null) => {
    setDraft(nextDraft);
    setComparison(nextComparison);
    setPublished(null);
    setFormError('');
    setForm({
      title: nextDraft.title || '',
      subtitle: nextDraft.subtitle || '',
      brand: nextDraft.brand || '',
      category: nextDraft.category || '家居生活',
      spec: nextDraft.spec || '',
      priceYuan: centsToYuanInput(nextDraft.priceCents),
      marketYuan: centsToYuanInput(nextDraft.marketPriceCents),
      stock: String(nextDraft.stock ?? 60),
      tags: (nextDraft.tags || []).join('、'),
      description: nextDraft.description || '',
    });
  };

  const handleDetectedBarcode = (text: string) => {
    setBarcode(text.trim());
    toast('识别成功，条码已填入', 'success');
    setCaptureError('');
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { setCaptureError('仅支持上传图片文件（JPG / PNG / WebP 等）'); return; }
    if (file.size > 8 * 1024 * 1024) { setCaptureError('图片大小不能超过 8MB，请压缩后再上传'); return; }
    if (imagePreview) URL.revokeObjectURL(imagePreview);
    setImagePreview(URL.createObjectURL(file));
    setImageFile(file);
    setCaptureError('');
    // 如果照片中带有条码，自动尝试识别（不阻断图片上传）。
    setDecodingImage(true);
    let objectUrl = '';
    try {
      objectUrl = URL.createObjectURL(file);
      const reader = new BrowserMultiFormatReader();
      const result = await reader.decodeFromImageUrl(objectUrl);
      const text = result?.getText?.();
      if (text) {
        setBarcode((prev) => prev || text);
        toast(`已从照片中识别到条码：${text}`, 'success');
      }
    } catch {
      // 图片没有可解码的条码是正常情况：仍然可以交给 AI 视觉或手动补充名称。
    } finally {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setDecodingImage(false);
    }
  };

  const generateDraft = async () => {
    if (draftLoading) return;
    if (!barcode.trim() && !hintName.trim() && !imageFile) {
      setCaptureError('请扫描条码、上传商品照片，或至少填写商品名称，AI 才能开始生成草稿。');
      return;
    }
    setCaptureError('');
    setDraftLoading(true);
    try {
      const fd = new FormData();
      fd.append('barcode', barcode.trim());
      fd.append('hintName', hintName.trim());
      fd.append('note', note.trim());
      fd.append('withComparison', String(withComparison));
      if (imageFile) fd.append('image', imageFile);
      const res = await api<{ draft: AiDraft; comparison: Comparison | null }>('/admin/ai/listing/draft', { method: 'POST', token: adminToken(), formData: fd });
      applyDraft(res.draft, res.comparison);
      toast('AI 草稿已生成，请核对后发布', 'success');
      window.setTimeout(() => document.getElementById('listing-editor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
    } catch (error: any) {
      setCaptureError(error?.message || 'AI 生成失败，请稍后重试');
    } finally {
      setDraftLoading(false);
    }
  };

  const resetAll = () => {
    setDraft(null); setComparison(null); setPublished(null); setFormError('');
    setBarcode(''); setHintName(''); setNote(''); setWithComparison(true);
    if (imagePreview) URL.revokeObjectURL(imagePreview);
    setImageFile(null); setImagePreview(''); setCaptureError(''); setForm(EMPTY_FORM);
  };

  const refreshComparison = async () => {
    if (!draft || recomparing) return;
    if (!form.title.trim()) { toast('请先填写商品标题', 'error'); return; }
    setRecomparing(true);
    try {
      const res = await api<{ comparison: Comparison }>('/admin/ai/listing/compare', {
        method: 'POST', token: adminToken(),
        body: { title: form.title.trim(), brand: form.brand.trim(), spec: form.spec.trim(), barcode: draft?.barcode || '', category: form.category, priceCents: yuanToCents(form.priceYuan), marketPriceCents: yuanToCents(form.marketYuan) },
      });
      setComparison(res.comparison);
      toast('已按当前标题与价格重新比价', 'success');
    } catch (error: any) {
      toast(error?.message || '比价失败，请稍后重试', 'error');
    } finally {
      setRecomparing(false);
    }
  };

  const previewDesign = useMemo(() => {
    if (!draft) return null;
    const priceCents = yuanToCents(form.priceYuan) || draft.priceCents;
    const base = draft.detailDesign || {};
    return {
      ...base,
      hero: {
        ...(base.hero || {}),
        title: form.title || draft.title,
        subtitle: form.subtitle || draft.subtitle,
        highlight: `到手价 ¥${(priceCents / 100).toFixed(2).replace(/\.00$/, '')}`,
      },
      sections: (base.sections || []).map((section) => (section.type === 'specs'
        ? { ...section, items: section.items.map((item) => (item.label === '品名' ? { ...item, value: form.title || draft.title } : item)) }
        : section)),
    };
  }, [draft, form.title, form.subtitle, form.priceYuan]);

  const saveProduct = async (status: 'published' | 'draft') => {
    if (!draft || saving) return;
    setFormError('');
    const title = form.title.trim();
    if (!title) { setFormError('商品标题不能为空'); return; }
    if (title.includes('请补充标题')) { setFormError('标题还是 AI 占位文案，请改成真实的商品名称后再上架'); return; }
    const priceCents = yuanToCents(form.priceYuan);
    if (priceCents <= 0) { setFormError('请填写大于 0 的销售价（元）'); return; }
    const stock = Number(form.stock);
    if (!Number.isInteger(stock) || stock < 0) { setFormError('库存需为大于等于 0 的整数'); return; }
    setSaving(status);
    try {
      const payload = {
        title, subtitle: form.subtitle.trim(), brand: form.brand.trim(), category: form.category, spec: form.spec.trim(),
        description: form.description.trim(), image: draft.image, images: draft.images?.length ? draft.images : [draft.image],
        tags: form.tags.split(/[、,，\n]/).map((t) => t.trim()).filter(Boolean).slice(0, 8),
        priceCents, marketPriceCents: Math.max(0, yuanToCents(form.marketYuan)), costCents: draft.costCents || 0, stock,
        status, detailDesign: previewDesign, aiMeta: draft.aiMeta, comparison, barcode: draft.barcode || '',
      };
      const res = await api<{ product: Product }>('/admin/products', { method: 'POST', token: adminToken(), body: payload });
      toast(status === 'published' ? `「${res.product.title}」已发布上架` : `「${res.product.title}」已存为草稿`, 'success');
      setPublished({ id: res.product.id, title: res.product.title, status: res.product.status });
      setDraft(null); setComparison(null); setFormError('');
      if (imagePreview) URL.revokeObjectURL(imagePreview);
      setImageFile(null); setImagePreview(''); setBarcode(''); setHintName(''); setNote('');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error: any) {
      setFormError(error?.message || '保存失败，请稍后重试');
    } finally {
      setSaving(null);
    }
  };

  const titlePlaceholder = Boolean(draft) && (form.title.includes('请补充标题') || draft?.title?.includes('请补充标题'));
  const steps = [
    { n: '01', label: '获取商品', desc: '扫码 / 拍照', active: !draft && !published },
    { n: '02', label: 'AI 生成', desc: '详情页 + 市场价格', active: draftLoading || Boolean(draft) },
    { n: '03', label: '核对发布', desc: '上架到商城', active: Boolean(published) },
  ];

  return (
    <div className="admin-page listing-page">
      <AdminPageHeader
        kicker="AI LISTING"
        title="AI 智能上架"
        subtitle="扫描商品条码或拍一张照片，AI 自动生成详情页设计与市场价格区间，可选用多平台比价建议价，核对后一键上架。"
      >
        <Link to="/admin/products" className="btn btn-ghost">商品管理 <ChevronRight size={15} /></Link>
      </AdminPageHeader>

      <ol className="step-strip">
        {steps.map((step) => (
          <li key={step.n} className={step.active ? 'is-active' : ''}>
            <span>{step.n}</span><div><strong>{step.label}</strong><em>{step.desc}</em></div>
          </li>
        ))}
      </ol>

      {published ? (
        <div className="published-banner">
          <span className="published-banner__icon"><PackageCheck size={22} /></span>
          <div>
            <strong>{published.status === 'published' ? '上架成功！' : '草稿已保存'}「{published.title}」</strong>
            <p>{published.status === 'published' ? '商品已出现在 H5 商城与小程序商城的商品列表中，详情页设计已同步渲染。' : '草稿不会对外展示，可稍后在商品管理中编辑并上架。'}</p>
          </div>
          <div className="published-banner__actions">
            {published.status === 'published' ? <Link to={`/product/${published.id}`} className="btn btn-primary btn-sm">查看商品页 <ExternalLink size={14} /></Link> : null}
            <Link to="/admin/products" className="btn btn-ghost btn-sm">商品列表</Link>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPublished(null)}>继续上架下一件</button>
          </div>
        </div>
      ) : null}

      <div className="listing-layout">
        <section className="panel capture-panel">
          <div className="panel-head">
            <div><p className="panel-kicker">STEP 01 · CAPTURE</p><h2>获取商品信息</h2></div>
            <span className="capture-mode">{aiVision ? '大模型视觉' : '本地智能引擎'}</span>
          </div>

          <div className="capture-tiles">
            <button type="button" className="capture-tile capture-tile--scan" onClick={() => setScanOpen(true)}>
              <span className="capture-tile__icon"><ScanLine size={24} /></span>
              <strong>扫码识别</strong>
              <em>条码 / 商品二维码</em>
            </button>
            <button type="button" className="capture-tile capture-tile--photo" onClick={() => fileInputRef.current?.click()}>
              <span className="capture-tile__icon"><Camera size={24} /></span>
              <strong>拍照 / 上传图片</strong>
              <em>{decodingImage ? '正在识别图中条码…' : 'JPG / PNG / WebP，≤ 8MB'}</em>
            </button>
            <input ref={fileInputRef} type="file" accept="image/*" className="visually-hidden" onChange={handleFileChange} aria-label="上传商品图片" />
          </div>

          {imagePreview ? (
            <div className="capture-preview">
              <img src={imagePreview} alt="已上传的商品照片预览" />
              <div>
                <strong>{imageFile?.name || '已选择的照片'}</strong>
                <span>{imageFile ? `${(imageFile.size / 1024).toFixed(0)} KB · AI 将参考照片生成商品资料` : ''}</span>
                <button type="button" className="text-link" onClick={() => { if (imagePreview) URL.revokeObjectURL(imagePreview); setImagePreview(''); setImageFile(null); }}><X size={14} /> 移除照片</button>
              </div>
            </div>
          ) : null}

          <div className="capture-form">
            <label className="field">
              <span>条码 / 二维码内容</span>
              <div className="input-with-action">
                <input value={barcode} onChange={(e) => setBarcode(e.target.value)} placeholder="扫码后自动填入，也可手动输入" maxLength={120} />
                <button type="button" className="icon-btn" aria-label="打开扫码" onClick={() => setScanOpen(true)}><ScanLine size={18} /></button>
              </div>
            </label>
            <label className="field">
              <span>商品名称 / 线索 <em>选填</em></span>
              <input value={hintName} onChange={(e) => setHintName(e.target.value)} placeholder="例如：白桃乌龙冷泡茶 12袋" maxLength={120} />
            </label>
            <label className="field">
              <span>补充说明 <em>选填</em></span>
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="例如：主打白桃香气、冷泡更清爽、目标人群学生党" maxLength={300} />
            </label>
            <label className="switch-row">
              <input type="checkbox" checked={withComparison} onChange={(e) => setWithComparison(e.target.checked)} />
              <span className="switch-ui" aria-hidden="true" />
              <span><strong>同时生成同品牌同款比价</strong><em>对比 4 家平台行情，给出建议上架价（演示数据）</em></span>
            </label>
          </div>

          <div className="sample-barcodes">
            <p><FlaskConical size={14} /> 没有实物？试用示例条码：</p>
            <div>
              {SAMPLE_BARCODES.map((sample) => (
                <button
                  type="button" key={sample.code}
                  className={`sample-chip ${barcode === sample.code ? 'is-active' : ''}`}
                  onClick={() => { setBarcode(sample.code); setHintName(sample.hint); setNote(''); setCaptureError(''); }}
                >
                  <span>{sample.emoji}</span>{sample.label}
                </button>
              ))}
            </div>
          </div>

          <div className={`notice-box ${aiVision ? 'notice-box--mint' : 'notice-box--blue'}`}>
            <Info size={16} />
            <p>{aiVision ? '已接入外部大模型：照片中的包装文字、品类与卖点会被识别并生成更完整的详情页。演示时请核对 AI 输出后再上架。' : '当前使用本地智能引擎：扫描条码或填写名称即可生成商品草稿；只有照片时无法识别包装文字，会给出基础模板并提示补全。配置 AI_API_KEY 后即可启用视觉大模型识别。'}</p>
          </div>

          {captureError ? <p className="form-error" role="alert">{captureError}</p> : null}

          <button type="button" className="btn btn-primary btn-block btn-lg" disabled={draftLoading} onClick={generateDraft}>
            {draftLoading ? <><Spinner light size={18} /> AI 正在生成详情页…</> : <><Sparkles size={18} /> AI 生成商品草稿</>}
          </button>
          <p className="capture-footnote"><Wand2 size={13} /> 生成内容包含：标题卖点、详情页设计、价格区间、多平台比价参考</p>
        </section>

        <section className={`panel editor-panel ${draft ? '' : 'editor-panel--empty'}`} id="listing-editor">
          {!draft ? (
            <div className="editor-empty">
              <div className="editor-empty__icon"><Sparkles size={30} /></div>
              <h2>等待 AI 生成商品草稿</h2>
              <p>在左侧扫码、上传照片或输入商品名称，AI 会生成一份可直接发布的商品资料：</p>
              <ul>
                <li><Check size={15} /> 标题、卖点文案与标签</li>
                <li><Check size={15} /> 手机端详情页设计与产品参数</li>
                <li><Check size={15} /> 建议售价、市场参考价</li>
                <li><Check size={15} /> 可选的多平台比价与建议价</li>
              </ul>
              <div className="editor-empty__hint"><Info size={15} /> 小提示：直接点击左侧「示例条码」即可快速体验完整流程。</div>
            </div>
          ) : (
            <>
              <div className="panel-head">
                <div><p className="panel-kicker">STEP 02 · REVIEW</p><h2>核对并发布</h2></div>
                <div className="editor-head-badges">
                  <span className={`admin-chip ${draft.aiMeta?.provider === 'openai-compatible' ? 'admin-chip--violet' : 'admin-chip--blue'}`}>
                    {draft.aiMeta?.provider === 'openai-compatible' ? `大模型 · ${draft.aiMeta?.model || 'AI'}` : '本地智能引擎'}
                  </span>
                  <span className="admin-chip admin-chip--warm">置信度 {Math.round((draft.confidence || 0) * 100)}%</span>
                </div>
              </div>

              {draft.aiMeta?.warnings?.length ? (
                <div className="warn-list">
                  {draft.aiMeta.warnings.map((warning, index) => <p key={index}><AlertTriangle size={15} /> {warning}</p>)}
                </div>
              ) : null}
              {titlePlaceholder ? (
                <div className="warn-list warn-list--strong"><p><AlertTriangle size={15} /> 当前标题还是占位文案，请补充真实商品名称后再发布（AI 未识别到具体商品）。</p></div>
              ) : null}

              <div className="editor-main">
                <div className="editor-image">
                  <img src={assetUrl(draft.image)} alt="商品主图" />
                  <div><span>主图</span><strong>{draft.aiMeta?.imageSource === 'upload' ? '来自你的照片' : (draft.image?.includes('/static/') ? '沿用现有商品图' : 'AI 生成占位主图')}</strong></div>
                </div>
                <div className="editor-fields form-grid">
                  <label className="field field--full">
                    <span>商品标题 <b>*</b></span>
                    <input value={form.title} onChange={(e) => updateForm('title', e.target.value)} maxLength={60} placeholder="请输入商品标题" />
                  </label>
                  <label className="field field--full">
                    <span>副标题 / 一句话卖点</span>
                    <input value={form.subtitle} onChange={(e) => updateForm('subtitle', e.target.value)} maxLength={110} placeholder="品牌 · 核心卖点" />
                  </label>
                  <label className="field">
                    <span>品牌</span>
                    <input value={form.brand} onChange={(e) => updateForm('brand', e.target.value)} maxLength={40} placeholder="品牌名称" />
                  </label>
                  <label className="field">
                    <span>分类</span>
                    <select value={form.category} onChange={(e) => updateForm('category', e.target.value)}>
                      {CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.emoji} {c.key}</option>)}
                    </select>
                  </label>
                  <label className="field">
                    <span>规格</span>
                    <input value={form.spec} onChange={(e) => updateForm('spec', e.target.value)} maxLength={40} placeholder="如 30ml / 10袋装" />
                  </label>
                  <label className="field">
                    <span>库存 <b>*</b></span>
                    <input type="number" min={0} step={1} value={form.stock} onChange={(e) => updateForm('stock', e.target.value)} />
                  </label>
                  <label className="field">
                    <span>销售价（元）<b>*</b></span>
                    <input type="number" min={0} step="0.01" value={form.priceYuan} onChange={(e) => updateForm('priceYuan', e.target.value)} />
                  </label>
                  <label className="field">
                    <span>市场参考价（元）</span>
                    <input type="number" min={0} step="0.01" value={form.marketYuan} onChange={(e) => updateForm('marketYuan', e.target.value)} />
                  </label>
                  <label className="field field--full">
                    <span>标签 <em>用顿号或逗号分隔，最多 8 个</em></span>
                    <input value={form.tags} onChange={(e) => updateForm('tags', e.target.value)} placeholder="如：以油养肤、敏感肌友好" />
                  </label>
                  <label className="field field--full">
                    <span>商品描述</span>
                    <textarea value={form.description} onChange={(e) => updateForm('description', e.target.value)} rows={3} maxLength={2000} placeholder="AI 生成的商品描述，可继续润色" />
                  </label>
                </div>
              </div>

              <div className="compare-editor">
                <div className="compare-editor__head">
                  <div><h3><RefreshCw size={16} /> 多平台比价</h3><p>以当前标题与市场参考价为基准，生成京东、天猫、拼多多、抖音商城的同款行情对比。</p></div>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={recomparing} onClick={refreshComparison}>{recomparing ? <Spinner size={14} /> : <RefreshCw size={14} />} {comparison ? '按当前信息重新比价' : '生成同品牌同款比价'}</button>
                </div>
                {comparison ? (
                  <>
                    <div className="compare-summary-row">
                      <div className="compare-summary compare-summary--suggest"><span>建议上架价</span><strong>{fmtMoney(comparison.summary.suggestedPriceCents)}</strong><button type="button" className="btn btn-primary btn-sm" onClick={() => { updateForm('priceYuan', centsToYuanInput(comparison.summary.suggestedPriceCents)); toast(`已采用建议价 ${fmtMoney(comparison.summary.suggestedPriceCents)}`, 'success'); }}><Check size={14} /> 采用</button></div>
                      <div className="compare-summary"><span>平台最低</span><strong>{fmtMoney(comparison.summary.lowestCents)}</strong></div>
                      <div className="compare-summary"><span>平台均价</span><strong>{fmtMoney(comparison.summary.averageCents)}</strong></div>
                      <div className="compare-summary"><span>平台最高</span><strong>{fmtMoney(comparison.summary.highestCents)}</strong></div>
                    </div>
                    <div className="compare-edit-table">
                      {comparison.quotes.map((quote) => (
                        <a key={`${quote.platform}-${quote.shopName}`} href={quote.url} target="_blank" rel="noreferrer noopener" className="compare-edit-row">
                          <span className={`platform-dot platform-${quote.platformKey || 'other'}`}>{quote.platform.slice(0, 1)}</span>
                          <div className="compare-edit-row__name"><strong>{quote.platform}</strong><em>{quote.shopName}</em></div>
                          <span className="compare-edit-row__meta">评分 {quote.rating} · 月销 {quote.sales}</span>
                          <div className="compare-edit-row__price">{quote.isLowest ? <small>最低</small> : null}<strong>{fmtMoney(quote.priceCents)}</strong></div>
                          <ExternalLink size={14} />
                        </a>
                      ))}
                    </div>
                    <p className="compare-disclaimer">{comparison.disclaimer}</p>
                  </>
                ) : <div className="compare-empty">尚未生成比价。点击右上角「生成同品牌同款比价」，可对比 4 家平台的市场价格并一键采用建议价。</div>}
              </div>

              {formError ? <p className="form-error" role="alert">{formError}</p> : null}
              <div className="editor-actions">
                <button type="button" className="btn btn-ghost" disabled={saving !== null} onClick={resetAll}>放弃本次草稿</button>
                <button type="button" className="btn btn-soft" disabled={saving !== null} onClick={() => saveProduct('draft')}>{saving === 'draft' ? <Spinner size={16} /> : null} 存为草稿</button>
                <button type="button" className="btn btn-primary btn-lg" disabled={saving !== null} onClick={() => saveProduct('published')}>
                  {saving === 'published' ? <><Spinner light size={18} /> 正在发布…</> : <><Sparkles size={18} /> 确认发布上架</>}
                </button>
              </div>
              <p className="editor-foot-note"><Info size={13} /> 发布后商品会立即出现在商城中；AI 生成的文案与价格请人工核对后使用。</p>
            </>
          )}
        </section>
      </div>

      {draft ? (
        <section className="panel preview-panel">
          <div className="panel-head">
            <div><p className="panel-kicker">LIVE PREVIEW</p><h2>详情页设计预览</h2></div>
            <span className="panel-meta">按 H5 商城手机端样式实时预览 · {fmtDateTime(draft.aiMeta?.generatedAt)} 生成</span>
          </div>
          <div className="preview-stage">
            <div className="preview-phone">
              <div className="preview-phone__top"><span /><span /><span /></div>
              <div className="preview-product-hero">
                <img src={assetUrl(draft.image)} alt="商品主图预览" />
                <span className="preview-hero-badge">{previewDesign?.hero?.badge || '星集优选'}</span>
              </div>
              <div className="preview-product-info">
                <div className="preview-tags">{(form.tags || '').split(/[、,，]/).map((t) => t.trim()).filter(Boolean).slice(0, 4).map((tag) => <span key={tag}>#{tag}</span>)}</div>
                <h3>{form.title || '商品标题'}</h3>
                <p>{form.subtitle}</p>
                <div className="preview-price"><strong>{fmtMoney(yuanToCents(form.priceYuan) || draft.priceCents)}</strong>{yuanToCents(form.marketYuan) > 0 ? <s>{fmtMoney(yuanToCents(form.marketYuan))}</s> : null}<em>AI 设计预览</em></div>
              </div>
              <DetailDesignView design={previewDesign} product={{ description: form.description }} className="preview-design" />
            </div>
          </div>
        </section>
      ) : null}

      <ScannerModal open={scanOpen} onClose={() => setScanOpen(false)} onDetected={handleDetectedBarcode} />
    </div>
  );
}
