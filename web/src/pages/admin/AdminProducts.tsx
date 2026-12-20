import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Plus, Search, Pencil, Archive, Eye, EyeOff, RefreshCw, AlertTriangle, Package, Sparkles, ChevronRight, RotateCcw, Trash2,
} from 'lucide-react';
import { adminToken, api, assetUrl } from '../../lib/api';
import { useFetch } from '../../lib/hooks';
import { toast } from '../../lib/toast';
import { centsToYuanInput, fmtDateTime, fmtMoney, yuanToCents } from '../../lib/format';
import type { Product } from '../../lib/types';
import AdminPageHeader from '../../components/AdminPageHeader';
import { AssetImage, EmptyState, ErrorBlock, LoadingBlock, Modal, Spinner } from '../../components/ui';

const CATEGORIES = ['美妆个护', '食品饮料', '家居生活', '数码配件', '康养产品'];
const STATUS_LABEL: Record<string, string> = { published: '在售', draft: '草稿', archived: '已归档' };

interface EditForm {
  title: string; subtitle: string; brand: string; category: string; priceYuan: string; marketYuan: string; stock: string; status: string;
}

export default function AdminProducts() {
  const feed = useFetch<{ products: Product[] }>(() => api('/admin/products?limit=100', { token: adminToken() }), []);
  const products = feed.data?.products || [];
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('全部');
  const [status, setStatus] = useState('全部');
  const [editing, setEditing] = useState<Product | null>(null);
  const [form, setForm] = useState<EditForm>({ title: '', subtitle: '', brand: '', category: '', priceYuan: '', marketYuan: '', stock: '', status: 'draft' });
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState('');
  const [archiving, setArchiving] = useState<Product | null>(null);
  const [deleting, setDeleting] = useState<Product | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const counts = useMemo(() => ({
    published: products.filter((p) => p.status === 'published').length,
    draft: products.filter((p) => p.status === 'draft').length,
    archived: products.filter((p) => p.status === 'archived').length,
    low: products.filter((p) => p.status === 'published' && p.stock <= 10).length,
  }), [products]);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return products.filter((p) => {
      if (category !== '全部' && p.category !== category) return false;
      if (status !== '全部' && p.status !== status) return false;
      if (!keyword) return true;
      return `${p.title} ${p.brand} ${p.sku} ${(p.tags || []).join(' ')}`.toLowerCase().includes(keyword);
    });
  }, [products, query, category, status]);

  const openEdit = (product: Product) => {
    setEditing(product);
    setEditError('');
    setForm({
      title: product.title, subtitle: product.subtitle || '', brand: product.brand || '', category: product.category,
      priceYuan: centsToYuanInput(product.priceCents), marketYuan: centsToYuanInput(product.marketPriceCents),
      stock: String(product.stock), status: product.status,
    });
  };

  const saveEdit = async () => {
    if (!editing || saving) return;
    setEditError('');
    if (!form.title.trim()) { setEditError('商品标题不能为空'); return; }
    if (yuanToCents(form.priceYuan) <= 0) { setEditError('售价必须大于 0'); return; }
    if (!Number.isInteger(Number(form.stock)) || Number(form.stock) < 0) { setEditError('库存需为大于等于 0 的整数'); return; }
    setSaving(true);
    try {
      await api(`/admin/products/${editing.id}`, {
        method: 'PUT', token: adminToken(),
        body: {
          title: form.title.trim(), subtitle: form.subtitle.trim(), brand: form.brand.trim(), category: form.category,
          priceCents: yuanToCents(form.priceYuan), marketPriceCents: Math.max(0, yuanToCents(form.marketYuan)),
          stock: Number(form.stock), status: form.status,
        },
      });
      toast('商品信息已更新', 'success');
      setEditing(null);
      feed.reload();
    } catch (error: any) {
      setEditError(error?.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const toggleStatus = async (product: Product) => {
    if (busyId) return;
    setBusyId(product.id);
    const next = product.status === 'published' ? 'draft' : 'published';
    try {
      await api(`/admin/products/${product.id}`, { method: 'PUT', token: adminToken(), body: { status: next } });
      toast(next === 'published' ? `「${product.title}」已上架` : `「${product.title}」已下架为草稿`, 'success');
      feed.reload();
    } catch (error: any) {
      toast(error?.message || '操作失败', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const confirmArchive = async () => {
    if (!archiving || busyId) return;
    setBusyId(archiving.id);
    try {
      await api(`/admin/products/${archiving.id}`, { method: 'DELETE', token: adminToken() });
      toast(`「${archiving.title}」已归档`, 'success');
      setArchiving(null);
      feed.reload();
    } catch (error: any) {
      toast(error?.message || '归档失败', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleting || busyId) return;
    setBusyId(deleting.id);
    try {
      const res = await api<{ ok: boolean; orderRefs: number }>(`/admin/products/${deleting.id}/permanent`, { method: 'DELETE', token: adminToken() });
      toast(`「${deleting.title}」已永久删除${res.orderRefs ? `，${res.orderRefs} 笔历史订单快照已保留` : ''}`, 'success');
      setDeleting(null);
      feed.reload();
    } catch (error: any) {
      toast(error?.message || '删除失败', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const restore = async (product: Product) => {
    if (busyId) return;
    setBusyId(product.id);
    try {
      await api(`/admin/products/${product.id}`, { method: 'PUT', token: adminToken(), body: { status: 'draft' } });
      toast('已恢复到草稿箱', 'success');
      feed.reload();
    } catch (error: any) {
      toast(error?.message || '恢复失败', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="admin-page products-page">
      <AdminPageHeader kicker="CATALOG" title="商品管理" subtitle="管理商品价格、库存与上下架状态；也可以直接调用 AI 智能上架，让 AI 生成详情页与市场定价。">
        <button type="button" className="btn btn-ghost" onClick={() => feed.reload()} disabled={feed.loading}>{feed.loading ? <Spinner size={15} /> : <RefreshCw size={15} />} 刷新</button>
        <Link to="/admin/listing" className="btn btn-primary"><Sparkles size={16} /> AI 上架新品</Link>
      </AdminPageHeader>

      <section className="stat-mini-row">
        <button type="button" className={`stat-mini ${status === 'published' ? 'is-active' : ''}`} onClick={() => setStatus(status === 'published' ? '全部' : 'published')}><span>在售商品</span><strong>{counts.published}</strong></button>
        <button type="button" className={`stat-mini ${status === 'draft' ? 'is-active' : ''}`} onClick={() => setStatus(status === 'draft' ? '全部' : 'draft')}><span>草稿箱</span><strong>{counts.draft}</strong></button>
        <button type="button" className={`stat-mini ${status === 'archived' ? 'is-active' : ''}`} onClick={() => setStatus(status === 'archived' ? '全部' : 'archived')}><span>已归档</span><strong>{counts.archived}</strong></button>
        <div className="stat-mini stat-mini--warn"><span><AlertTriangle size={14} /> 库存预警</span><strong>{counts.low}</strong></div>
      </section>

      <section className="panel table-panel">
        <div className="table-toolbar">
          <label className="search-box search-box--admin">
            <Search size={17} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索商品名称、品牌或 SKU" aria-label="搜索商品" />
          </label>
          <select className="admin-select" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="按分类筛选">
            <option value="全部">全部分类</option>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select className="admin-select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="按状态筛选">
            <option value="全部">全部状态</option>
            <option value="published">在售</option>
            <option value="draft">草稿</option>
            <option value="archived">已归档</option>
          </select>
        </div>

        {feed.loading && !feed.data ? <LoadingBlock label="正在读取商品库…" /> : feed.error ? <ErrorBlock message={feed.error} onRetry={feed.reload} /> : filtered.length ? (
          <div className="table-wrap">
            <table className="data-table products-table">
              <thead><tr><th>商品</th><th>分类</th><th>售价 / 市场价</th><th>库存</th><th>状态</th><th>更新时间</th><th className="th-actions">操作</th></tr></thead>
              <tbody>
                {filtered.map((product) => (
                  <tr key={product.id}>
                    <td>
                      <div className="product-cell">
                        <div className="product-cell__media"><AssetImage src={product.image} alt={product.title} /></div>
                        <div className="product-cell__info"><strong>{product.title}</strong><span>{product.brand || '星集严选'} · {product.sku}</span></div>
                      </div>
                    </td>
                    <td><span className="soft-badge">{product.category}</span></td>
                    <td><strong>{fmtMoney(product.priceCents)}</strong><span className="td-sub td-strike">{product.marketPriceCents > product.priceCents ? fmtMoney(product.marketPriceCents) : '—'}</span></td>
                    <td><span className={`stock-pill ${product.stock === 0 ? 'stock-pill--out' : product.stock <= 10 ? 'stock-pill--low' : ''}`}>{product.stock === 0 ? '已售罄' : `剩 ${product.stock} 件`}</span></td>
                    <td><span className={`status-pill status-pill--${product.status === 'published' ? 'paid' : product.status === 'draft' ? 'pending' : 'cancelled'}`}>{STATUS_LABEL[product.status] || product.status}</span></td>
                    <td className="td-muted">{fmtDateTime(product.updatedAt)}</td>
                    <td>
                      <div className="row-actions">
                        <button type="button" className="btn btn-ghost btn-xs" onClick={() => openEdit(product)}><Pencil size={13} /> 编辑</button>
                        {product.status !== 'archived' ? (
                          <button type="button" className="btn btn-ghost btn-xs" disabled={busyId === product.id} onClick={() => toggleStatus(product)}>
                            {busyId === product.id ? <Spinner size={13} /> : product.status === 'published' ? <EyeOff size={13} /> : <Eye size={13} />}
                            {product.status === 'published' ? '下架' : '上架'}
                          </button>
                        ) : (
                          <button type="button" className="btn btn-ghost btn-xs" disabled={busyId === product.id} onClick={() => restore(product)}><RotateCcw size={13} /> 恢复</button>
                        )}
                        {product.status === 'published' ? <Link to={`/product/${product.id}`} className="btn btn-ghost btn-xs" target="_blank"><ChevronRight size={13} /> 查看</Link> : null}
                        {product.status !== 'archived' ? <button type="button" className="icon-btn icon-btn--danger" aria-label={`归档${product.title}`} title="归档（可恢复）" onClick={() => setArchiving(product)}><Archive size={15} /></button> : null}
                        <button type="button" className="icon-btn icon-btn--danger" aria-label={`删除${product.title}`} title="永久删除（不可恢复）" onClick={() => setDeleting(product)}><Trash2 size={15} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState icon={<Package size={26} />} title="没有符合条件的商品" description="调整筛选条件，或让 AI 帮你上架一件新品。" action={<Link to="/admin/listing" className="btn btn-primary"><Plus size={16} /> AI 上架新品</Link>} />
        )}
        <div className="table-footnote">共 {filtered.length} 件商品 · 库存 ≤10 件会标记预警；归档后不会在前台展示，可随时恢复为草稿。</div>
      </section>

      <Modal
        open={Boolean(editing)} onClose={() => setEditing(null)} title={`编辑商品 · ${editing?.title || ''}`} size="lg"
        footer={(
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>取消</button>
            <button type="button" className="btn btn-primary" disabled={saving} onClick={saveEdit}>{saving ? <Spinner light size={16} /> : null} 保存修改</button>
          </>
        )}
      >
        <div className="edit-product-top">
          <div className="edit-product-top__media"><AssetImage src={editing?.image} alt={editing?.title || ''} /></div>
          <div><strong>{editing?.sku}</strong><span>发布于 {fmtDateTime(editing?.createdAt)}</span><span>AI 详情页设计{editing?.detailDesign ? '已生成' : '暂未生成（使用默认模板）'}</span></div>
        </div>
        <div className="form-grid">
          <label className="field field--full"><span>商品标题</span><input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={60} /></label>
          <label className="field field--full"><span>副标题</span><input value={form.subtitle} onChange={(e) => setForm({ ...form, subtitle: e.target.value })} maxLength={110} /></label>
          <label className="field"><span>品牌</span><input value={form.brand} onChange={(e) => setForm({ ...form, brand: e.target.value })} maxLength={40} /></label>
          <label className="field"><span>分类</span><select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
          <label className="field"><span>售价（元）</span><input type="number" min={0} step="0.01" value={form.priceYuan} onChange={(e) => setForm({ ...form, priceYuan: e.target.value })} /></label>
          <label className="field"><span>市场参考价（元）</span><input type="number" min={0} step="0.01" value={form.marketYuan} onChange={(e) => setForm({ ...form, marketYuan: e.target.value })} /></label>
          <label className="field"><span>库存</span><input type="number" min={0} step={1} value={form.stock} onChange={(e) => setForm({ ...form, stock: e.target.value })} /></label>
          <label className="field"><span>状态</span><select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}><option value="published">在售</option><option value="draft">草稿</option><option value="archived">已归档</option></select></label>
        </div>
        {editError ? <p className="form-error" role="alert">{editError}</p> : null}
      </Modal>

      <Modal
        open={Boolean(archiving)} onClose={() => setArchiving(null)} title="归档商品" size="sm"
        footer={(
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setArchiving(null)}>取消</button>
            <button type="button" className="btn btn-danger" disabled={busyId === archiving?.id} onClick={confirmArchive}>{busyId === archiving?.id ? <Spinner light size={16} /> : <Archive size={15} />} 确认归档</button>
          </>
        )}
      >
        <p className="confirm-text">确定要把「<strong>{archiving?.title}</strong>」归档吗？归档后商品不会在前台展示，但历史订单与数据会保留，可随时在「已归档」中恢复。</p>
      </Modal>

      <Modal
        open={Boolean(deleting)} onClose={() => setDeleting(null)} title="永久删除商品" size="sm"
        footer={(
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setDeleting(null)}>取消</button>
            <button type="button" className="btn btn-danger" disabled={busyId === deleting?.id} onClick={confirmDelete}>{busyId === deleting?.id ? <Spinner light size={16} /> : <Trash2 size={15} />} 确认永久删除</button>
          </>
        )}
      >
        <p className="confirm-text">确定要永久删除「<strong>{deleting?.title}</strong>」吗？删除后<strong>不可恢复</strong>，前台和后台列表都不再显示；历史订单里的商品快照会保留。只是想暂时下架，请使用「归档」。</p>
      </Modal>
    </div>
  );
}
