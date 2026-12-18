import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, ArrowLeft, Wallet, Link2, Plus, ShieldCheck, Clock3, CheckCircle2, Copy, Check, LogOut, CreditCard, Menu, X, ChevronDown, Activity, Users } from 'lucide-react';

const API = import.meta.env.VITE_API_URL || 'http://localhost:4000';
const FALLBACK_CURRENCIES = ['NGN','USD','GHS','KES','ZAR','EUR','GBP','CAD','AUD','JPY','XOF','EGP','INR','AED','TRY','CNY'];
const CURRENCY_SYMBOLS = { NGN:'₦', USD:'$', ZAR:'R', GHS:'GH₵', KES:'KSh', EUR:'€', GBP:'£', CAD:'C$', AUD:'A$', JPY:'¥', XOF:'CFA', EGP:'E£', INR:'₹', AED:'AED ', TRY:'₺', CNY:'¥' };
const money = (kobo, currency='NGN') => {
  const code = (currency || 'NGN').toUpperCase();
  const value = (kobo || 0) / 100;
  const num = new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}).format(value);
  if (CURRENCY_SYMBOLS[code]) return `${CURRENCY_SYMBOLS[code]}${num}`;
  try { return new Intl.NumberFormat('en-US',{style:'currency',currency:code,maximumFractionDigits:2}).format(value); }
  catch { return `${code} ${num}`; }
};
const date = value => new Date(value).toLocaleDateString('en-NG',{day:'numeric',month:'short',year:'numeric'});
const appUrl = import.meta.env.VITE_PUBLIC_APP_URL || window.location.origin;
const shortWallet = w => w ? `${w.slice(0,9)}…${w.slice(-6)}` : 'Wallet not configured';
const getVisitorId = () => {
  try {
    let v = localStorage.getItem('paycom_visitor_id');
    if(!v || v.length < 6){ v = 'v_' + (crypto.randomUUID ? crypto.randomUUID().replace(/-/g,'') : Math.random().toString(36).slice(2)+Date.now().toString(36)); localStorage.setItem('paycom_visitor_id', v); }
    return v;
  } catch { return 'v_anon' + Math.random().toString(36).slice(2,12); }
};
const fmtAgo = ms => {
  const s = Math.floor(ms/1000);
  if(s < 60) return `${s}s ago`;
  const m = Math.floor(s/60);
  if(m < 60) return `${m} minute${m===1?'':'s'} ago`;
  const h = Math.floor(m/60);
  if(h < 24) return `${h} hour${h===1?'':'s'} ago`;
  const d = Math.floor(h/24);
  return `${d} day${d===1?'':'s'} ago`;
};
function ProviderLogo({ src, name, size='' }){
  if(src) return <img className={`logoImg ${size}`} src={src} alt={`${name} logo`} onError={e=>{e.currentTarget.style.display='none';}}/>;
  return <span className={`logoFallback ${size}`}>{(name||'?').trim().slice(0,1).toUpperCase()}</span>;
}
const readLogoFile = file => new Promise((resolve,reject)=>{
  if(!file) return reject(new Error('No file selected.'));
  if(!/^image\/(png|jpeg|jpg|webp|gif)$/i.test(file.type)) return reject(new Error('Logo must be a PNG, JPG, WebP or GIF image.'));
  if(file.size > 45000) return reject(new Error('Logo image must be under 45KB.'));
  const fr=new FileReader();
  fr.onload=()=>resolve(String(fr.result));
  fr.onerror=()=>reject(new Error('Could not read image file.'));
  fr.readAsDataURL(file);
});

const fileToSlip = file => new Promise((resolve,reject)=>{
  if(!file) return reject(new Error('Choose a payment slip file first.'));
  const type = (file.type || '').toLowerCase();
  if(type === 'application/pdf'){
    if(file.size > 1800000) return reject(new Error('PDF slip must be under 1.8MB.'));
    const fr = new FileReader();
    fr.onload = () => resolve({ filename: file.name || 'payment-slip.pdf', mimeType: 'application/pdf', dataBase64: String(fr.result).replace(/^data:[^;]+;base64,/, '') });
    fr.onerror = () => reject(new Error('Could not read PDF file.'));
    fr.readAsDataURL(file);
    return;
  }
  if(!/^image\/(jpeg|jpg|png|webp)$/.test(type)) return reject(new Error('Payment slip must be a JPG, PNG, WebP image or PDF.'));
  if(file.size > 15000000) return reject(new Error('Image is too large.'));
  const img = new Image();
  const url = URL.createObjectURL(file);
  img.onload = () => {
    try{
      const maxDim = 1400;
      let { width, height } = img;
      if(width > maxDim || height > maxDim){ const scale = Math.min(maxDim/width, maxDim/height); width = Math.round(width*scale); height = Math.round(height*scale); }
      const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0,0,width,height); ctx.drawImage(img,0,0,width,height);
      let q = 0.72; let dataUrl = canvas.toDataURL('image/jpeg', q);
      while(dataUrl.length > 2200000 && q > 0.35){ q -= 0.12; dataUrl = canvas.toDataURL('image/jpeg', q); }
      URL.revokeObjectURL(url);
      const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
      if(base64.length * 0.75 > 2 * 1024 * 1024) return reject(new Error('Payment slip is too large. Maximum size is 2MB.'));
      resolve({ filename: (file.name || 'payment-slip').replace(/\.[^.]+$/, '') + '.jpg', mimeType: 'image/jpeg', dataBase64: base64 });
    }catch(err){ URL.revokeObjectURL(url); reject(new Error('Could not process image.')); }
  };
  img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read image file.')); };
  img.src = url;
});
const requestNotifications = async () => {
  if(typeof Notification === 'undefined'){ setNotifStatus('unsupported'); return 'unsupported'; }
  try{
    const perm = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
    setNotifStatus(perm);
    if(perm === 'granted'){ try{ new Notification('PAYCOM notifications enabled', { body: 'You will be notified about payment link updates.' }); }catch{} }
    return perm;
  }catch{ setNotifStatus('denied'); return 'denied'; }
};

async function copyText(text){
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    try {
      const ta=document.createElement('textarea'); ta.value=text; ta.style.position='fixed'; ta.style.opacity='0';
      document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta); return true;
    } catch { return false; }
  }
}

function CopyButton({ text, label='Copy wallet address', copiedKey, setCopiedKey, id }){
  const copied = copiedKey === id;
  return <button type="button" className={`copyBtn ${copied?'copied':''}`} onClick={async e=>{e.stopPropagation();const ok=await copyText(text);if(ok){setCopiedKey(id);setTimeout(()=>setCopiedKey(k=>k===id?'':k),2000);}}}>
    {copied?<Check size={14}/>:<Copy size={14}/>} {copied?'Copied!':label}
  </button>;
}

function WalletCard({ provider, copiedKey, setCopiedKey, idPrefix='pay' }){
  if(!provider || !provider.wallet_address) return null;
  return <div className="walletCard">
    <div className="walletHead"><b>RECEIVING WALLET</b><span className="countPill">{provider.network || 'Network not set'}</span></div>
    <div className="walletMeta"><span>Send payment to this admin-configured wallet address on {provider.network || 'the configured network'}.</span></div>
    <code className="walletAddr">{provider.wallet_address}</code>
    <CopyButton text={provider.wallet_address} copiedKey={copiedKey} setCopiedKey={setCopiedKey} id={`${idPrefix}-${provider.id}`}/>
  </div>;
}

export default function App(){
  const [token,setToken] = useState(localStorage.getItem('paylink_token')||'');
  const [user,setUser] = useState(null);
  const isAdmin = !!user?.isAdmin;
  const [orders,setOrders] = useState([]);
  const [authMode,setAuthMode] = useState('login');
  const [email,setEmail] = useState('');
  const [password,setPassword] = useState('');
  const [description,setDescription] = useState('');
  const [amount,setAmount] = useState('');
  const [currency,setCurrency] = useState('NGN');
  const [customCurrency,setCustomCurrency] = useState('');
  const [currencies,setCurrencies] = useState(FALLBACK_CURRENCIES);
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState('');
  const [error,setError] = useState('');
  const [selected,setSelected] = useState(null);
  const [selectedError, setSelectedError] = useState('');
  const [mobileMenu,setMobileMenu] = useState(false);
  const [cryptoProviders,setCryptoProviders] = useState([]);
  const [adminProviders,setAdminProviders] = useState([]);
  const [providerName,setProviderName] = useState('');
  const [providerWebsite,setProviderWebsite] = useState('');
  const [providerTemplate,setProviderTemplate] = useState('');
  const [providerWallet,setProviderWallet] = useState('');
  const [providerNetwork,setProviderNetwork] = useState('');
  const [adminOpen,setAdminOpen] = useState(false);
  const [selectedProviderId,setSelectedProviderId] = useState('');
  const [pickerOpen,setPickerOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');
  const [view, setView] = useState('overview');
  const [providerLogo, setProviderLogo] = useState('');
  const [analytics, setAnalytics] = useState(null);
  const [analyticsDenied, setAnalyticsDenied] = useState(false);
  const [analyticsError, setAnalyticsError] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [authScreen, setAuthScreen] = useState('auth'); // auth | forgot
  const [resetEmail, setResetEmail] = useState('');
  const [resetPassword, setResetPassword] = useState('');
  const [resetConfirm, setResetConfirm] = useState('');
  const [resetNotice, setResetNotice] = useState('');
  const [resetError, setResetError] = useState('');
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [pwNotice, setPwNotice] = useState('');
  const [pwError, setPwError] = useState('');
  const [providerKind, setProviderKind] = useState('onramp');
  const [exchangeFlow, setExchangeFlow] = useState(null);
  const [slip, setSlip] = useState(null);
  const [slipBusy, setSlipBusy] = useState(false);
  const [slipError, setSlipError] = useState('');
  const [slipNotice, setSlipNotice] = useState('');
  const [notifStatus, setNotifStatus] = useState(typeof Notification!=='undefined' ? Notification.permission : 'unsupported');
  const [adminOrders, setAdminOrders] = useState([]);
  const [adminSlip, setAdminSlip] = useState(null);
  const [adminSlipLoading, setAdminSlipLoading] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [adminBusy, setAdminBusy] = useState(false);
  const [adminOrderError, setAdminOrderError] = useState('');
  const routeOrderId = window.location.pathname.match(/^\/pay\/([^/]+)/)?.[1];
  const checkoutMatch = window.location.pathname.match(/^\/checkout\/([^/]+)/);

  const request = async (path, options={}) => {
    const response = await fetch(`${API}${path}`,{...options,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{ }),...(options.headers||{})}});
    const data = await response.json().catch(()=>({}));
    if(!response.ok){ const err=new Error(data.error||'Request failed'); err.status=response.status; throw err; }
    return data;
  };
  const refresh = async () => { if(!token)return; try { const [me,list,cp]=await Promise.all([request('/api/me'),request('/api/orders'),fetch(`${API}/api/crypto-providers`).then(r=>r.json())]); if(!me.user?.isAdmin){ logout(); setError('PAYCOM workspace is for administrators only.'); return; } setUser(me.user);setOrders(list.orders);setCryptoProviders(cp.providers||[]); } catch(e){ if(e.status===401||e.status===403||/sign in|administrators only|Unauthorized/i.test(e.message)){ logout(); setError(e.message||'PAYCOM workspace is for administrators only.'); } else setError(e.message); } };
  useEffect(()=>{refresh()},[token]);
  useEffect(()=>{
    if(!token || !isAdmin){ setAnalytics(null); setAnalyticsDenied(false); return; }
    let stop=false;
    const load=async()=>{
      try{
        const r=await fetch(`${API}/api/admin/analytics`,{headers:{Authorization:`Bearer ${token}`}});
        if(stop) return;
        if(r.status===403||r.status===401){ setAnalyticsDenied(true); setAnalytics(null); return; }
        const d=await r.json();
        if(!r.ok) throw new Error(d.error||'Could not load analytics');
        setAnalytics(d); setAnalyticsDenied(false); setAnalyticsError('');
      }catch(e){ if(!stop) setAnalyticsError(e.message); }
    };
    load();
    const timer=setInterval(load,10000);
    return ()=>{stop=true; clearInterval(timer);};
  },[token,isAdmin]);
  useEffect(()=>{
    fetch(`${API}/api/crypto-providers`).then(r=>r.json()).then(d=>setCryptoProviders(d.providers||[])).catch(()=>{});
    fetch(`${API}/api/currencies`).then(r=>r.json()).then(d=>{if(Array.isArray(d.currencies)&&d.currencies.length)setCurrencies(d.currencies)}).catch(()=>{});
  },[]);
  useEffect(()=>{
    if(!selectedProviderId) return;
    if(!cryptoProviders.some(p=>p.id===selectedProviderId)) setSelectedProviderId('');
  },[cryptoProviders]);

  const paidTotals = useMemo(()=>{
    const totals={};
    for(const o of orders){ if(o.status!=='paid') continue; const c=(o.currency||'NGN').toUpperCase(); totals[c]=(totals[c]||0)+(o.amountKobo||0); }
    return totals;
  },[orders]);
  const paidDisplay = useMemo(()=>{
    const entries=Object.entries(paidTotals);
    if(!entries.length) return money(0,'NGN');
    return entries.map(([c,v])=>money(v,c)).join(' · ');
  },[paidTotals]);
  const pending = orders.filter(o=>o.status!=='paid').length;
  const selectedProvider = cryptoProviders.find(p=>p.id===selectedProviderId) || null;

  async function submitReset(e){
    e.preventDefault(); setResetError(''); setResetNotice('');
    if(resetPassword.length < 10){ setResetError('New password must be at least 10 characters.'); return; }
    if(resetPassword !== resetConfirm){ setResetError('Passwords do not match.'); return; }
    setBusy(true);
    try{
      const r=await fetch(`${API}/api/auth/reset-password`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:resetEmail,newPassword:resetPassword})});
      const d=await r.json().catch(()=>({}));
      if(!r.ok) throw new Error(d.error||'Could not reset password.');
      setResetNotice(d.message||'Password changed. You can sign in with your new password.');
      setResetEmail(''); setResetPassword(''); setResetConfirm('');
      setAuthMode('login'); setAuthScreen('auth'); setError('');
    }catch(e){ setResetError(e.message); } finally { setBusy(false); }
  }
  async function submitChangePassword(e){
    e.preventDefault(); setPwError(''); setPwNotice('');
    if(newPw.length < 10){ setPwError('New password must be at least 10 characters.'); return; }
    if(newPw !== confirmPw){ setPwError('Passwords do not match.'); return; }
    setBusy(true);
    try{
      const d=await request('/api/auth/change-password',{method:'POST',body:JSON.stringify({currentPassword:curPw,newPassword:newPw})});
      setPwNotice(d.message||'Password updated.'); setCurPw(''); setNewPw(''); setConfirmPw('');
    }catch(e){ setPwError(e.message); } finally { setBusy(false); }
  }
  function logout(){localStorage.removeItem('paylink_token');setToken('');setUser(null);setOrders([]);}
  async function authenticate(e){
    e.preventDefault();setBusy(true);setError('');
    try{
      const data=await request('/api/auth/login',{method:'POST',body:JSON.stringify({email,password})});
      if(!data.user?.isAdmin){ setError('PAYCOM workspace is for administrators only.'); return; }
      localStorage.setItem('paylink_token',data.token);setToken(data.token);setUser(data.user||null);setPassword('');
    }catch(e){ setError(e.message); } finally { setBusy(false); }
  }
  const orderCurrency = currency==='__custom' ? customCurrency.trim().toUpperCase() : currency;
  async function createOrder(e){
    e.preventDefault();setBusy(true);setError('');
    if(!/^[A-Z]{3}$/.test(orderCurrency)){setError('Enter a valid 3-letter currency code.');setBusy(false);return;}
    try{await request('/api/orders',{method:'POST',body:JSON.stringify({description,amount:Number(amount),currency:orderCurrency,customerName:customerName.trim()})});setDescription('');setAmount('');setCustomerName('');setNotice(`Payment request created in ${orderCurrency}.`);await refresh();}catch(e){setError(e.message)}finally{setBusy(false)}
  }
  async function loadAdminProviders(){try{const d=await request('/api/admin/crypto-providers');setAdminProviders(d.providers||[]);setAdminOpen(true);setError('')}catch(e){setError(e.message)}}
  async function addCryptoProvider(e){
    e.preventDefault();setBusy(true);setError('');
    try{await request('/api/admin/crypto-providers',{method:'POST',body:JSON.stringify({name:providerName,kind:providerKind,websiteUrl:providerWebsite,checkoutUrlTemplate:providerTemplate,walletAddress:providerWallet,network:providerNetwork,displayMode:'auto',enabled:true,logoUrl:providerLogo})});setProviderName('');setProviderWebsite('');setProviderTemplate('');setProviderWallet('');setProviderNetwork('');setProviderLogo('');setProviderKind('onramp');await loadAdminProviders();const d=await fetch(`${API}/api/crypto-providers`).then(r=>r.json());setCryptoProviders(d.providers||[]);setNotice('Crypto provider added.');}
    catch(e){setError(e.message)}finally{setBusy(false)}
  }
  async function toggleCryptoProvider(p){try{await request(`/api/admin/crypto-providers/${p.id}`,{method:'PATCH',body:JSON.stringify({enabled:!p.enabled})});await loadAdminProviders();const d=await fetch(`${API}/api/crypto-providers`).then(r=>r.json());setCryptoProviders(d.providers||[])}catch(e){setError(e.message)}}
  async function updateProviderLogo(p, file){
    if(!file) return;
    setError('');
    try{
      const dataUrl=await readLogoFile(file);
      await request(`/api/admin/crypto-providers/${p.id}`,{method:'PATCH',body:JSON.stringify({logoUrl:dataUrl})});
      await loadAdminProviders();
      const d=await fetch(`${API}/api/crypto-providers`).then(r=>r.json());setCryptoProviders(d.providers||[]);
      setNotice(`Logo updated for ${p.name}.`);
    }catch(e){setError(e.message)}
  }
  async function startCryptoCheckout(order,providerId){
    if(!providerId){setError('Select a payment provider first.');return;}
    const orderId = (order && order.id) || routeOrderId;
    if(!orderId){setError('Payment link not found. Please reopen the link.');return;}
    setBusy(true);setError('');
    try{
      const prov=cryptoProviders.find(p=>p.id===providerId);
      if(prov && prov.kind === 'exchange'){
        const url = prov.url || prov.website_url || 'https://www.bybit.com/';
        const flow = { orderId, provider: { id: prov.id, name: prov.name, network: prov.network, wallet_address: prov.wallet_address, logo_url: prov.logo_url, url, kind: 'exchange' }, url, startedAt: new Date().toISOString() };
        try{ localStorage.setItem(`paycom_exchange_${orderId}`, JSON.stringify(flow)); }catch{}
        setExchangeFlow(flow);
        setSlipNotice(''); setSlipError('');
        if(typeof Notification !== 'undefined' && Notification.permission === 'default'){ requestNotifications().catch(()=>{}); }
        try{ window.open(url, '_blank', 'noopener,noreferrer'); }catch{}
        setBusy(false);
        setTimeout(()=>{ try{ document.getElementById('slip-section')?.scrollIntoView({behavior:'smooth', block:'start'}); }catch{} }, 250);
        return;
      }
      // Refresh provider list first in case ids changed since the page loaded.
      let fresh=null;
      try{
        const pl=await fetch(`${API}/api/crypto-providers`).then(r=>r.json());
        fresh=pl.providers||[];
        setCryptoProviders(fresh);
      }catch{}
      let useId=providerId;
      let current=fresh?.find(p=>p.id===providerId) || prov;
      if(fresh && !fresh.some(p=>p.id===providerId) && prov){
        const match=fresh.find(p=>p.name===prov.name || (p.wallet_address && p.wallet_address===prov.wallet_address));
        if(match){ useId=match.id; current=match; }
      }
      let r=await fetch(`${API}/api/public/orders/${encodeURIComponent(orderId)}/crypto/${encodeURIComponent(useId)}/checkout`,{method:'POST'});
      let d=await r.json().catch(()=>({}));
      if(!r.ok && r.status===404 && current){
        // Retry via body route with provider name so stale ids still resolve.
        r=await fetch(`${API}/api/public/orders/${encodeURIComponent(orderId)}/crypto-checkout`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({providerId:useId,providerName:current.name})});
        d=await r.json().catch(()=>({}));
      }
      if(!r.ok) throw new Error(d.error||'Unable to open crypto checkout.');
      const wallet=d.receivingWallet||current?.wallet_address||'';
      const network=d.network||current?.network||'';
      const logo=d.logoUrl||current?.logo_url||'';
      window.location.assign(`/checkout/${encodeURIComponent(orderId)}?provider=${encodeURIComponent(d.provider)}&url=${encodeURIComponent(d.checkoutUrl)}&ref=${encodeURIComponent(d.reference)}&wallet=${encodeURIComponent(wallet)}&network=${encodeURIComponent(network)}&logo=${encodeURIComponent(logo)}`);
    }catch(e){setError(e.message);setBusy(false)}
  }
  async function openPublicOrder(id){
    setSelectedError('');
    try{const r=await fetch(`${API}/api/orders/${id}`);const d=await r.json();if(!r.ok)throw new Error(d.error);setSelected(d.order);setSlip(d.slip||null);}catch(e){setSelectedError(e.message)}
    try{
      const stored=localStorage.getItem(`paycom_exchange_${id}`);
      if(stored) setExchangeFlow(JSON.parse(stored));
    }catch{}
  }
  async function loadAdminOrders(){
    if(!token || !isAdmin) return;
    try{
      const d=await request('/api/admin/orders');
      setAdminOrders(d.orders||[]); setAdminOrderError('');
    }catch(e){ setAdminOrderError(e.message); }
  }
  useEffect(()=>{ if(token && isAdmin) loadAdminOrders(); },[token,isAdmin,view]);
  async function viewAdminSlip(order){
    const slipId = order?.slip?.id || order?.slipId;
    if(!slipId){ setAdminOrderError('No slip uploaded for this order.'); return; }
    setAdminSlipLoading(true); setAdminOrderError('');
    try{
      const d=await request(`/api/admin/slips/${slipId}`);
      setAdminSlip({ ...d.slip, orderId: order.id, orderDescription: order.description, amountKobo: order.amountKobo, currency: order.currency, customerName: order.customerName, userEmail: order.userEmail });
      setRejectReason('');
    }catch(e){ setAdminOrderError(e.message); } finally { setAdminSlipLoading(false); }
  }
  async function confirmAdminOrder(orderId){
    setAdminBusy(true); setAdminOrderError('');
    try{
      await request(`/api/admin/orders/${orderId}/confirm`,{method:'POST'});
      setSlipNotice('Payment confirmed. Order marked as paid.');
      setAdminSlip(null); await loadAdminOrders(); await refresh();
    }catch(e){ setAdminOrderError(e.message); } finally { setAdminBusy(false); }
  }
  async function rejectAdminOrder(orderId){
    setAdminBusy(true); setAdminOrderError('');
    try{
      await request(`/api/admin/orders/${orderId}/reject`,{method:'POST',body:JSON.stringify({reason:rejectReason.trim()})});
      setAdminSlip(null); setRejectReason(''); await loadAdminOrders(); await refresh();
    }catch(e){ setAdminOrderError(e.message); } finally { setAdminBusy(false); }
  }
  async function uploadSlipFile(orderId, file, provider){
    setSlipBusy(true); setSlipError(''); setSlipNotice('');
    try{
      const { filename, mimeType, dataBase64 } = await fileToSlip(file);
      const providerId = provider?.id || selectedProviderId || '';
      const r = await fetch(`${API}/api/public/orders/${encodeURIComponent(orderId)}/payment-slip`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({providerId,providerName:provider?.name||'',filename,mimeType,dataBase64})});
      const d = await r.json().catch(()=>({}));
      if(!r.ok) throw new Error(d.error||'Could not upload payment slip.');
      setSlip(d.slip||null); setSlipNotice(d.message||'Slip uploaded — awaiting admin confirmation.');
      setSelected(prev=>prev?{...prev,status:'slip_uploaded'}:prev);
    }catch(e){ setSlipError(e.message); } finally { setSlipBusy(false); }
  }
  function clearExchangeFlow(){
    if(routeOrderId){ try{ localStorage.removeItem(`paycom_exchange_${routeOrderId}`); }catch{} }
    setExchangeFlow(null);
  }
  useEffect(()=>{if(routeOrderId)openPublicOrder(routeOrderId)},[]);
  useEffect(()=>{
    if(!routeOrderId) return;
    const visitorId=getVisitorId();
    const params=new URLSearchParams(window.location.search);
    const name=(params.get('name')||params.get('customer')||'').trim();
    const send=async(endpoint,extra={})=>{
      try{ await fetch(`${API}/api/analytics/${endpoint}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({visitorId,orderId:routeOrderId,...extra})}); }catch{}
    };
    send('visit', name?{name}:{});
    const hb=setInterval(()=>send('heartbeat'),20000);
    const onVisible=()=>{ if(document.visibilityState==='visible') send('heartbeat'); };
    document.addEventListener('visibilitychange', onVisible);
    return ()=>{ clearInterval(hb); document.removeEventListener('visibilitychange', onVisible); };
  },[routeOrderId]);
  const share = async order => {
    const url=`${appUrl}/pay/${order.id}`;
    const text=`Payment request: ${order.description} — ${money(order.amountKobo,order.currency)}\nPay securely: ${url}`;
    if(navigator.share){try{await navigator.share({title:'Pay with PAYCOM',text,url})}catch{}}
    else {await navigator.clipboard.writeText(text);setNotice('Payment link copied. Paste it into WhatsApp.')}
  };

  if(checkoutMatch){
    const params=new URLSearchParams(window.location.search);
    const url=params.get('url');
    const providerName=params.get('provider')||'Crypto provider';
    const wallet=params.get('wallet')||'';
    const network=params.get('network')||'';
    const logo=params.get('logo')||'';
    const ref=params.get('ref')||'';
    return <div className="checkoutShell">
      <div className="inAppTabBar">
        <Brand/>
        <div className="inAppTabs">
          <button className="inAppTab" onClick={()=>window.location.assign(`/pay/${checkoutMatch[1]}`)}><ArrowLeft size={14}/> Payment link</button>
          <span className="inAppTab active"><ShieldCheck size={14}/> {providerName} checkout</span>
        </div>
        <div className="inAppActions">
          {url&&url.startsWith('https://')&&<a className="openBrowserBtn" href={url} target="_blank" rel="noopener noreferrer">Open in browser ↗</a>}
        </div>
      </div>
      {wallet&&<div className="walletPin">
        <div className="walletPinLeft">
          <ProviderLogo src={logo} name={providerName} size="lg"/>
          <div className="walletPinInfo">
            <div className="walletPinHead"><b>RECEIVING WALLET · {providerName}</b>{network&&<span className="networkBadge">{network}</span>}</div>
            <code className="walletPinAddr">{wallet}</code>
            <span className="walletPinHint">Send the crypto payment to this admin-configured address on {network||'the stated network'}. Verify the network before sending.</span>
          </div>
        </div>
        <CopyButton text={wallet} label="Copy address" copiedKey={copiedKey} setCopiedKey={setCopiedKey} id="checkout-wallet"/>
      </div>}
      <div className="checkoutFrameWrap">
        {url&&url.startsWith('https://')
          ?<iframe className="checkoutFrame" title={`${providerName} checkout`} src={url} referrerPolicy="no-referrer" allow="payment *; clipboard-read; clipboard-write; camera; microphone; notifications" sandbox="allow-forms allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation"/>
          :<div className="alert error">The configured checkout URL is invalid.</div>}
      </div>
      <div className="checkoutFooter">
        <span>{providerName} checkout runs inside PAYCOM{ref?` · Ref ${ref}`:''}. If the provider page does not load below, use “Open in browser”.</span>
      </div>
    </div>;
  }

  if(routeOrderId && !selected){
    return <div className="publicPage standalonePay">
      <Brand/>
      <div className="publicCard">
        <div className="successIcon"><CreditCard/></div>
        <div className="eyebrow">PAYCOM PAYMENT LINK</div>
        {selectedError
          ? <><h1>Payment link unavailable</h1><p className="muted">{selectedError}</p></>
          : <><h1>Loading payment link…</h1><p className="muted">Preparing your secure payment page.</p></>}
      </div>
    </div>;
  }

  if(routeOrderId && selected){
    const flow = exchangeFlow && exchangeFlow.orderId===selected.id ? exchangeFlow : null;
    const flowProvider = flow ? flow.provider : null;
    const slipProvider = selectedProvider || (flowProvider ? cryptoProviders.find(p=>p.id===flowProvider.id) : null) || flowProvider;
    const orderPaid = selected.status==='paid';
    const slipStatus = orderPaid ? 'confirmed' : (slip?.status === 'uploaded' ? 'slip_uploaded' : (selected.status === 'rejected' || slip?.status === 'rejected' ? 'rejected' : (selected.status === 'slip_uploaded' || slip?.status === 'uploaded' ? 'slip_uploaded' : 'pending')));
    const showSlip = !orderPaid && (flow || slip || slipStatus !== 'pending' || (selectedProvider && selectedProvider.kind === 'exchange'));
    const statusLabel = orderPaid ? 'Confirmed' : slipStatus === 'slip_uploaded' ? 'Slip uploaded' : slipStatus === 'rejected' ? 'Rejected' : 'Awaiting payment';
    return <div className="publicPage">
      {flow && <div className="exchangeBar" data-testid="exchange-bar">
        <div className="exchangeBarTop">
          <div className="exchangeBarTitle">
            <ProviderLogo src={flowProvider?.logo_url} name={flowProvider?.name}/>
            <div>
              <b>Send payment to admin address</b>
              <span>{flowProvider?.name} P2P · {flowProvider?.network || 'network not set'}</span>
            </div>
            {flowProvider?.network && <span className="networkBadge">{flowProvider.network}</span>}
          </div>
          <div className="exchangeBarActions">
            <a className="exchangeOpenBtn" href={flow.url} target="_blank" rel="noopener noreferrer">Open exchange ↗</a>
            <button type="button" className="exchangeReturnBtn" onClick={()=>{ document.getElementById('slip-section')?.scrollIntoView({behavior:'smooth', block:'start'}); }}>Return to payment link</button>
          </div>
        </div>
        <div className="exchangeAddrRow">
          <code className="exchangeAddr">{flowProvider?.wallet_address}</code>
          <CopyButton text={flowProvider?.wallet_address||''} label="Copy address" copiedKey={copiedKey} setCopiedKey={setCopiedKey} id="exchange-wallet"/>
        </div>
        <ol className="exchangeSteps">
          <li>Buy crypto on {flowProvider?.name} P2P (USDT on {flowProvider?.network || 'the stated network'}).</li>
          <li>Withdraw to this admin address on {flowProvider?.network || 'the stated network'}.</li>
          <li>Return to this PAYCOM tab and upload your payment slip below.</li>
        </ol>
      </div>}
      <Brand/>
      <div className="publicCard">
        <div className="successIcon"><CreditCard/></div>
        <div className="eyebrow">SECURE PAYMENT REQUEST</div>
        <h1>{selected.description}</h1>
        <div className="bigAmount">{money(selected.amountKobo, selected.currency)}</div>
        <p className="muted">Order #{selected.id} · {statusLabel}</p>
        {orderPaid
          ? <div className="alert success">Payment confirmed. This order has been marked as paid.</div>
          : <>
            {slipStatus==='rejected' && <div className="alert error" style={{textAlign:'left'}}>Payment slip rejected: {selected.rejectionReason || slip?.rejectReason || 'please upload a clearer slip.'}</div>}
            {slipStatus==='slip_uploaded' && <div className="alert success">Slip uploaded — awaiting admin confirmation.</div>}
            <p style={{marginTop:18}}>Choose a payment provider:</p>
            {cryptoProviders.length===0
              ? <div className="alert error" style={{textAlign:'left'}}>No payment provider is configured yet. Please contact the merchant.</div>
              : <div className="providerPicker">
                  <button type="button" className="providerPickerBtn" onClick={()=>setPickerOpen(o=>!o)} aria-haspopup="listbox" aria-expanded={pickerOpen}>
                    {selectedProvider
                      ? <span className="selRow"><ProviderLogo src={selectedProvider.logo_url} name={selectedProvider.name}/><span className="selText"><b>{selectedProvider.name}</b><small>{selectedProvider.kind==='exchange'?'Exchange (P2P)':''}{selectedProvider.kind==='exchange'?' · ':''}{selectedProvider.network || 'network not set'} · {shortWallet(selectedProvider.wallet_address)}</small></span></span>
                      : <span className="placeholder">Select a payment provider</span>}
                    <ChevronDown size={16}/>
                  </button>
                  {pickerOpen && <div className="providerMenu" role="listbox" aria-label="Payment providers">
                    {cryptoProviders.map(p=><button type="button" key={p.id} role="option" aria-selected={selectedProviderId===p.id} className={`providerOption ${selectedProviderId===p.id?'chosen':''}`} onClick={()=>{setSelectedProviderId(p.id);setPickerOpen(false);setError('');}}>
                      <input type="checkbox" readOnly checked={selectedProviderId===p.id} tabIndex={-1} aria-hidden="true"/>
                      <span className="optRow"><ProviderLogo src={p.logo_url} name={p.name}/><span className="optText"><b>{p.name}{p.kind==='exchange'?' · Exchange':''}</b><small>{p.network || 'Network not set'} · {shortWallet(p.wallet_address)}</small></span></span>
                    </button>)}
                  </div>}
                </div>}
            {selectedProvider && <WalletCard provider={selectedProvider} copiedKey={copiedKey} setCopiedKey={setCopiedKey} idPrefix="pay"/>}
            {cryptoProviders.length>0 && <button className="primary full" style={{marginTop:16}} disabled={busy||!selectedProviderId} onClick={()=>startCryptoCheckout(selected.id, selectedProviderId)}>{busy?'Preparing secure checkout…':(selectedProvider?.kind==='exchange'?'Continue to payment (opens exchange)':'Continue to payment')}</button>}
            <p className="tiny muted" style={{marginTop:14}}>{selectedProvider?.kind==='exchange'
              ? 'Exchange providers open the exchange website in a new tab. Keep this PAYCOM tab open: it pins the admin wallet address and lets you upload your payment slip after paying.'
              : "Crypto checkout opens the selected provider's hosted page inside PAYCOM. An order stays pending until the provider confirms payment. The receiving wallet shown is the merchant's admin-configured address on the stated network."}</p>

            {showSlip && <div id="slip-section" className="slipSection" data-testid="slip-section">
              <div className="slipHead">
                <b>Upload payment slip</b>
                <span className="countPill">{slipStatus==='confirmed'?'Confirmed':slipStatus==='slip_uploaded'?'Awaiting confirmation':slipStatus==='rejected'?'Rejected':'Required'}</span>
              </div>
              {!slipProvider && <label className="payerLabel" style={{marginTop:4}}>Select the provider you paid with
                <select value={selectedProviderId} onChange={e=>setSelectedProviderId(e.target.value)} aria-label="Provider for slip">
                  <option value="">Select provider…</option>
                  {cryptoProviders.map(p=><option key={p.id} value={p.id}>{p.name} ({p.network||'network'})</option>)}
                </select>
              </label>}
              {slip && <div className="slipMeta">Last slip: <b>{slip.filename}</b> · {Math.round((slip.sizeBytes||0)/1024)} KB · {slip.status}{slip.rejectReason?` · ${slip.rejectReason}`:''}</div>}
              <div className="slipInputs">
                <label className="slipUploadBtn">
                  <input type="file" accept="image/*" capture="environment" data-testid="slip-camera-input" onChange={e=>{ const f=e.target.files?.[0]; e.target.value=''; if(f) uploadSlipFile(selected.id, f, slipProvider); }}/>
                  Take photo of slip
                </label>
                <label className="slipUploadBtn secondary">
                  <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" data-testid="slip-file-input" onChange={e=>{ const f=e.target.files?.[0]; e.target.value=''; if(f) uploadSlipFile(selected.id, f, slipProvider); }}/>
                  Choose file (JPG/PNG/WebP/PDF)
                </label>
              </div>
              <p className="tiny muted" style={{marginTop:8}}>Max 2MB. Slip is sent to the merchant admin for confirmation; the order is marked paid only after admin confirms.</p>
              {slipBusy && <div className="alert success" style={{marginTop:10,marginBottom:0}}>Uploading payment slip…</div>}
              {slipError && <div className="alert error" style={{marginTop:10,marginBottom:0}}>{slipError}</div>}
              {slipNotice && !slipBusy && <div className="alert success" style={{marginTop:10,marginBottom:0}}>{slipNotice}</div>}
              {flow && <button type="button" className="secondaryBtn" style={{marginTop:10}} onClick={clearExchangeFlow}>Hide pinned exchange bar</button>}
            </div>}
          </>}
        {(error||notice)&&<div className={`alert ${error?'error':'success'}`}>{error||notice}</div>}
        {!orderPaid && <div className="notifRow">
          {notifStatus==='granted'
            ? <span className="tiny muted">Notifications enabled for payment updates.</span>
            : notifStatus==='denied'
              ? <span className="tiny muted">Notifications blocked in browser settings. You can still pay and upload slips normally.</span>
              : notifStatus==='unsupported'
                ? null
                : <button type="button" className="secondaryBtn" onClick={requestNotifications}>Enable notifications</button>}
        </div>}
      </div>
    </div>;
  }

  if(!token && authScreen==='forgot') return <div className="authShell"><div className="authCard"><Brand/>
    <div className="eyebrow">ACCOUNT RECOVERY</div>
    <h1>Reset your password</h1>
    <p className="muted">Enter your registered email and choose a new password. Your old password will stop working immediately.</p>
    <form onSubmit={submitReset} className="stack">
      <label>Registered email address<input type="email" required value={resetEmail} onChange={e=>setResetEmail(e.target.value)} placeholder="you@example.com"/></label>
      <label>New password<input type="password" minLength="10" required value={resetPassword} onChange={e=>setResetPassword(e.target.value)} placeholder="At least 10 characters"/></label>
      <label>Confirm new password<input type="password" minLength="10" required value={resetConfirm} onChange={e=>setResetConfirm(e.target.value)} placeholder="Re-enter new password"/></label>
      <button className="primary full" disabled={busy}>{busy?'Updating password…':'Change password'}</button>
    </form>
    {resetError&&<div className="alert error">{resetError}</div>}
    <p className="switch"><button type="button" onClick={()=>{setAuthScreen('auth');setResetError('')}}>← Back to sign in</button></p>
    <div className="secure"><ShieldCheck size={15}/> Administrator password reset. No email service is connected; reset completes directly on this screen.</div>
  </div></div>;

  if(!token) return <div className="authShell"><div className="authCard"><Brand/>
    <div className="eyebrow">ADMINISTRATOR ACCESS</div>
    <h1>Administrator sign in</h1>
    <p className="muted">The PAYCOM workspace is for administrators only. Payment links are public and never require a login.</p>
    <form onSubmit={authenticate} className="stack">
      <label>Admin email address<input type="email" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="admin@example.com"/></label>
      <label>Password<input type="password" minLength="10" required value={password} onChange={e=>setPassword(e.target.value)} placeholder="At least 10 characters"/></label>
      <button className="primary full" disabled={busy}>{busy?'Please wait…':'Sign in'}</button>
    </form>
    {error&&<div className="alert error">{error}</div>}
    {resetNotice&&<div className="alert success">{resetNotice}</div>}
    <p className="switch" style={{marginTop:14,marginBottom:0}}><button type="button" onClick={()=>{setAuthScreen('forgot');setError('');setResetNotice('')}}>Forgot password?</button></p>
    <div className="secure"><ShieldCheck size={15}/> Public sign-up is disabled. Only the administrator account can sign in.</div>
  </div></div>;

  const adminOrdersPanel = (
    <section className="panel adminOrdersPanel" data-testid="admin-orders-panel">
      <div className="analyticsHead">
        <div><div className="eyebrow">PAYMENT CONFIRMATIONS</div><h2 style={{margin:0,font:'700 17px Manrope,sans-serif'}}>Orders & payment slips</h2></div>
        <button type="button" className="secondaryBtn" onClick={loadAdminOrders}>Refresh</button>
      </div>
      {adminOrderError && <div className="alert error" style={{marginBottom:10}}>{adminOrderError}</div>}
      {adminOrders.length===0
        ? <div className="analyticsEmpty">No orders yet. Orders and uploaded payment slips appear here for confirmation.</div>
        : <div className="analyticsTableWrap"><table className="analyticsTable adminOrdersTable">
            <thead><tr><th>ORDER</th><th>CUSTOMER</th><th>AMOUNT</th><th>STATUS</th><th>SLIP</th><th>ACTIONS</th></tr></thead>
            <tbody>{adminOrders.map(o=>{
              const st = o.status==='paid' ? 'confirmed' : o.status==='slip_uploaded' ? 'slip_uploaded' : o.status==='rejected' ? 'rejected' : 'pending';
              return <tr key={o.id} data-order={o.id}>
                <td><b>{o.description}</b><small>#{o.id} · {date(o.createdAt)}</small></td>
                <td>{o.customerName || '—'}<small>{o.userEmail || ''}</small></td>
                <td><b>{money(o.amountKobo,o.currency)}</b><small>{o.currency}</small></td>
                <td><span className={`chip slip-${st}`}>{st==='confirmed'?'Confirmed':st==='slip_uploaded'?'Slip uploaded':st==='rejected'?'Rejected':'Pending'}</span>{o.rejectionReason&&<small>{o.rejectionReason}</small>}</td>
                <td>{o.slip ? <button type="button" className="secondaryBtn" onClick={()=>viewAdminSlip(o)}>View slip</button> : <span className="muted">—</span>}</td>
                <td>{o.status==='paid' ? <span className="muted tiny">Confirmed {o.confirmedAt?new Date(o.confirmedAt).toLocaleString('en-NG',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):''}</span> : (o.slip ? <div className="adminOrderActions"><button type="button" className="confirmBtn" disabled={adminBusy} onClick={()=>confirmAdminOrder(o.id)}>Confirm payment</button><button type="button" className="rejectBtn" disabled={adminBusy} onClick={()=>{ setAdminSlip({orderId:o.id,orderDescription:o.description,slip:o.slip,noData:true}); setRejectReason(''); }}>Reject</button></div> : <span className="muted tiny">Awaiting slip</span>)}</td>
              </tr>;
            })}</tbody>
          </table></div>}
    </section>
  );

  const adminSlipModal = adminSlip && (
    <div className="modalOverlay" onClick={()=>setAdminSlip(null)}>
      <div className="modalCard" onClick={e=>e.stopPropagation()}>
        <div className="modalHead"><div><div className="eyebrow">PAYMENT SLIP</div><b>{adminSlip.orderDescription || 'Order'} · #{adminSlip.orderId}</b></div><button type="button" className="iconBtn" onClick={()=>setAdminSlip(null)}><X size={18}/></button></div>
        {adminSlipLoading ? <p className="muted">Loading slip…</p> : adminSlip.dataUrl
          ? (adminSlip.mimeType === 'application/pdf'
            ? <iframe title="Payment slip PDF" src={adminSlip.dataUrl} className="slipPreviewPdf"/>
            : <img className="slipPreviewImg" src={adminSlip.dataUrl} alt="Uploaded payment slip"/>)
          : <p className="muted">Select “View slip” on an order to preview the uploaded slip.</p>}
        {adminSlip.filename && <p className="tiny muted" style={{marginTop:8}}>{adminSlip.filename} · {Math.round((adminSlip.sizeBytes||0)/1024)} KB · uploaded {adminSlip.uploadedAt?new Date(adminSlip.uploadedAt).toLocaleString():''}</p>}
        <div className="modalActions">
          <input placeholder="Rejection reason (optional)" value={rejectReason} onChange={e=>setRejectReason(e.target.value)} aria-label="Rejection reason"/>
          <button type="button" className="confirmBtn" disabled={adminBusy} onClick={()=>confirmAdminOrder(adminSlip.orderId)}>Confirm payment</button>
          <button type="button" className="rejectBtn" disabled={adminBusy} onClick={()=>rejectAdminOrder(adminSlip.orderId)}>Reject</button>
        </div>
      </div>
    </div>
  );

  const analyticsPanel = (
    <section className="panel analyticsPanel">
      <div className="analyticsHead">
        <div><div className="eyebrow">USER ANALYTICS</div><h2 style={{margin:0,font:'700 17px Manrope,sans-serif'}}>Visitors on your payment links</h2></div>
        {analytics && <div className="analyticsStats"><span className="chip online"><Users size={11} style={{verticalAlign:'-1px',marginRight:4}}/>{analytics.online} online</span><span className="chip offline">{analytics.offline} offline</span></div>}
      </div>
      {analyticsDenied
        ? <p className="muted" style={{fontSize:11,margin:0}}>Live visitor analytics are available to the administrator account.</p>
        : analyticsError && !analytics
          ? <p className="alert error" style={{marginBottom:0}}>{analyticsError}</p>
          : !analytics
            ? <p className="muted" style={{fontSize:11,margin:0}}>Loading visitor activity…</p>
            : analytics.visits.length===0
              ? <div className="analyticsEmpty">No payment-link visits recorded yet. Visitors appear here as soon as they open a /pay link.</div>
              : <div className="analyticsTableWrap"><table className="analyticsTable">
                  <thead><tr><th>VISITOR</th><th>PAYMENT LINK</th><th>STATUS</th><th>LAST SEEN</th></tr></thead>
                  <tbody>{analytics.visits.map(v=><tr key={v.id} data-visitor={v.visitorId}>
                    <td><b>{v.name}</b><small>{v.country ? `${v.country} · ` : ''}{v.visits} visit{v.visits===1?'':'s'}</small></td>
                    <td>{v.orderDescription || 'Payment link'}<small>{v.linkPath}</small></td>
                    <td>{v.online ? <span className="chip online"><span className="statusDot online"/>Online now</span> : <span className="chip offline"><span className="statusDot"/>Offline · offline since {fmtAgo(v.offlineSinceMs)}</span>}</td>
                    <td>{new Date(v.lastSeen).toLocaleString('en-NG',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit'})}<small>{fmtAgo(Math.max(0,Date.now()-Date.parse(v.lastSeen)))}</small></td>
                  </tr>)}</tbody>
                </table></div>}
      <p className="tiny muted" style={{marginBottom:0,marginTop:10}}>Online = seen within the last {Math.round((analytics?.onlineThresholdMs||60000)/1000)} seconds. Refreshes automatically every 10 seconds.</p>
    </section>
  );

  const ordersList = (limit) => {
    const list = limit ? orders.slice(0,limit) : orders;
    return <div className="orderList">{list.map(o=><div className="orderRow" key={o.id}>
      <div className="orderSymbol"><CreditCard size={18}/></div>
      <div className="orderDetails"><b>{o.description}</b><span>#{o.id} · {date(o.createdAt)} · {o.currency}{o.customerName?` · ${o.customerName}`:''}</span></div>
      <div className="orderAmount"><b>{money(o.amountKobo,o.currency)}</b><span className={o.status==='paid'?'paid':'pending'}>{o.status==='paid'?'Confirmed':o.status==='slip_uploaded'?'Slip uploaded':o.status==='rejected'?'Rejected':'Pending'}</span></div>
      <div className="orderActions">
        <button className="iconBtn" title="Share link" onClick={()=>share(o)}><ArrowUpRight size={17}/></button>
        <button className="iconBtn" title="Copy link" onClick={()=>{navigator.clipboard.writeText(`${appUrl}/pay/${o.id}`);setNotice('Payment link copied.')}}><Copy size={16}/></button>
      </div>
    </div>)}</div>;
  };

  return <div className="appShell">
    <aside className={`sidebar ${mobileMenu?'show':''}`}>
      <Brand/>
      <div className="navLabel">WORKSPACE</div>
      <nav className="pillNav">
        <button className={`navItem navBtn ${view==='overview'?'active':''}`} onClick={()=>{setView('overview');setMobileMenu(false)}}><Wallet size={17}/> Dashboard overview</button>
        <button className={`navItem navBtn ${view==='links'?'active':''}`} onClick={()=>{setView('links');setMobileMenu(false)}}><Link2 size={17}/> Payment links</button>
        {isAdmin && <button className={`navItem navBtn ${view==='admin'?'active':''}`} onClick={()=>{setView('admin');loadAdminProviders();setMobileMenu(false)}}><ShieldCheck size={17}/> Crypto providers</button>}
        <button className={`navItem navBtn ${view==='account'?'active':''}`} onClick={()=>{setView('account');setMobileMenu(false)}}><ShieldCheck size={17}/> Account</button>
      </nav>
      <div className="navBottom">
        <div className="avatar">{user?.email?.[0]?.toUpperCase()||'P'}</div>
        <div className="userInfo"><b>{user?.email||'PAYCOM user'}</b><span>Merchant account</span></div>
        <button className="iconBtn" onClick={logout} title="Sign out"><LogOut size={17}/></button>
      </div>
    </aside>
    <main className="main">
      <header className="topbar">
        <button className="iconBtn mobileOnly" onClick={()=>setMobileMenu(!mobileMenu)}>{mobileMenu?<X/>:<Menu/>}</button>
        <div><span className="muted">Workspace /</span> {view==='overview'?'Overview':view==='links'?'Payment links':view==='admin'?'Crypto providers':'Account'}</div>
        <div className="topRight"><span className="liveDot"/> Secure workspace</div>
      </header>
      <div className="content">
        {(notice||error)&&<div className={`alert ${error?'error':'success'}`}>{error||notice}<button onClick={()=>{setError('');setNotice('')}}>×</button></div>}

        {view==='overview' && <>
          <div className="heroCard">
            <div className="heroTop">
              <div>
                <div className="heroEyebrow">HELLO, {user?.email?.split('@')[0]?.toUpperCase()||'MERCHANT'}</div>
                <div className="heroBalance">{paidDisplay}</div>
                <div className="heroLabel">PAID ORDERS BALANCE · {orders.length} payment links · {pending} awaiting payment</div>
              </div>
              <div className="heroBadge"><ShieldCheck size={16}/> {isAdmin ? 'Admin workspace' : 'Secure workspace'}</div>
            </div>
            <div className="actionRow">
              <button className="actionCircle" onClick={()=>setView('links')}><span className="actionIcon"><Plus size={18}/></span><span>New link</span></button>
              <button className="actionCircle" onClick={()=>setView('links')}><span className="actionIcon"><Link2 size={18}/></span><span>Payment links</span></button>
              {isAdmin && <button className="actionCircle" onClick={()=>{setView('admin');loadAdminProviders();}}><span className="actionIcon"><ShieldCheck size={18}/></span><span>Providers</span></button>}
              <button className="actionCircle" onClick={()=>setView('account')}><span className="actionIcon"><Wallet size={18}/></span><span>Account</span></button>
            </div>
          </div>
          <div className="stats">
            <div className="statCard"><div className="statHead">PAID ORDERS <CheckCircle2 size={17}/></div><strong>{paidDisplay}</strong><span className="statFoot">Confirmed payments</span></div>
            <div className="statCard"><div className="statHead">TOTAL REQUESTS <Link2 size={17}/></div><strong>{orders.length}</strong><span className="statFoot">All created orders</span></div>
            <div className="statCard"><div className="statHead">AWAITING PAYMENT <Clock3 size={17}/></div><strong>{pending}</strong><span className="statFoot">Pending orders</span></div>
          </div>
          {isAdmin && analyticsPanel}
          {isAdmin && adminOrdersPanel}
          <div className="columns">
            <section className="panel createPanel">
              <div className="panelTitle"><div><div className="eyebrow">NEW REQUEST</div><h2>Create payment link</h2></div><span className="roundIcon"><Plus/></span></div>
              <form onSubmit={createOrder} className="stack">
                <label>What is this payment for?<input value={description} onChange={e=>setDescription(e.target.value)} required minLength="2" maxLength="120" placeholder="e.g. Website design deposit"/></label>
                <label>Customer name (optional)<input value={customerName} onChange={e=>setCustomerName(e.target.value)} maxLength="80" placeholder="e.g. Ada Obi"/></label>
                <label>Amount<div className="amountInput"><span>{orderCurrency||'CUR'}</span><input type="number" min="0.01" step="0.01" value={amount} onChange={e=>setAmount(e.target.value)} required placeholder="25,000.00" style={{paddingLeft:10}}/></div></label>
                <label>Currency
                  <div className="currencyRow">
                    <select value={currency} onChange={e=>setCurrency(e.target.value)} aria-label="Currency">
                      {currencies.map(c=><option key={c} value={c}>{c}</option>)}
                      <option value="__custom">Other (custom code)…</option>
                    </select>
                    {currency==='__custom'&&<input value={customCurrency} onChange={e=>setCustomCurrency(e.target.value.toUpperCase().slice(0,3))} placeholder="e.g. CHF" maxLength={3} aria-label="Custom currency code"/>}
                  </div>
                </label>
                <button className="primary" disabled={busy}><Plus size={17}/> Create payment request</button>
              </form>
              <div className="hint"><ShieldCheck size={16}/> Your checkout is hosted by the selected payment provider.</div>
            </section>
            <section className="panel">
              <div className="panelTitle"><div><div className="eyebrow">RECENT ACTIVITY</div><h2>Your payment requests</h2></div><span className="countPill">{orders.length} total</span></div>
              {orders.length===0?<div className="empty"><div className="emptyIcon"><Link2/></div><b>No payment requests yet</b><span>Create your first link to get started.</span></div>:ordersList(5)}
              {orders.length>5&&<button className="secondaryBtn" style={{marginTop:12}} onClick={()=>setView('links')}>View all payment links →</button>}
            </section>
          </div>
        </>}

        {view==='links' && <>
          <div className="returnBar">
            <div style={{display:'flex',alignItems:'center',gap:12}}>
              <button className="returnBtn" onClick={()=>setView('overview')}><ArrowLeft size={15}/> Return to overview</button>
              <h1 className="pageTitle">Payment links</h1>
            </div>
            <span className="countPill">{orders.length} total</span>
          </div>
          <section className="panel">
            <div className="panelTitle"><div><div className="eyebrow">ALL REQUESTS</div><h2>Your payment requests</h2></div></div>
            {orders.length===0?<div className="empty"><div className="emptyIcon"><Link2/></div><b>No payment requests yet</b><span>Create your first link from the overview.</span></div>:ordersList()}
          </section>
          {isAdmin && <div style={{marginTop:18}}>{adminOrdersPanel}</div>}
        </>}

        {view==='admin' && isAdmin && <>
          <div className="returnBar">
            <div style={{display:'flex',alignItems:'center',gap:12}}>
              <button className="returnBtn" onClick={()=>setView('overview')}><ArrowLeft size={15}/> Return to overview</button>
              <h1 className="pageTitle">Crypto payment providers</h1>
            </div>
          </div>
          <section className="panel adminPanel">
            <p className="muted adminHint">Only the email configured as ADMIN_EMAIL on the API server can manage providers. Use a provider's approved hosted checkout URL. Templates support {`{order_id}`}, {`{amount}`}, {`{currency}`}, {`{reference}`}, {`{wallet_address}`}, {`{network}`} and {`{return_url}`}. Only use placeholders supported by your provider.</p>
            <form className="adminForm" onSubmit={addCryptoProvider}>
              <input required placeholder="Provider name (e.g. Alchemy Pay, Bybit)" value={providerName} onChange={e=>setProviderName(e.target.value)}/>
              <select value={providerKind} onChange={e=>setProviderKind(e.target.value)} aria-label="Provider type" data-testid="provider-kind">
                <option value="onramp">Onramp / hosted checkout (e.g. Alchemy Pay)</option>
                <option value="exchange">Exchange / P2P (e.g. Bybit, Bitget, Binance)</option>
              </select>
              <input type={providerKind==='exchange'?'url':'url'} required={providerKind!=='exchange'} placeholder={providerKind==='exchange'?'Exchange website URL (optional, default by name)':'Official HTTPS website URL'} value={providerWebsite} onChange={e=>setProviderWebsite(e.target.value)}/>
              <input required={providerKind==='onramp'} type="url" placeholder={providerKind==='exchange'?'Checkout URL template (not needed for exchange)':'HTTPS checkout URL template'} value={providerTemplate} onChange={e=>setProviderTemplate(e.target.value)}/>
              <input required placeholder="Receiving wallet address" value={providerWallet} onChange={e=>setProviderWallet(e.target.value)}/>
              <input required placeholder="Blockchain/network (e.g. Ethereum, TRON, BNB Smart Chain)" value={providerNetwork} onChange={e=>setProviderNetwork(e.target.value)}/>
              <input type="url" placeholder="Logo image URL (HTTPS, optional)" value={providerLogo.startsWith('data:')?'':providerLogo} onChange={e=>setProviderLogo(e.target.value)}/>
              <label className="logoUpload">Or upload logo (PNG/JPG/WebP/GIF, max 45KB)
                <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={async e=>{try{setProviderLogo(await readLogoFile(e.target.files?.[0]));setError('')}catch(err){setError(err.message)}}}/>
              </label>
              {providerLogo&&<div className="logoUpload"><ProviderLogo src={providerLogo} name={providerName||'P'}/> Logo preview <button type="button" className="secondaryBtn" onClick={()=>setProviderLogo('')}>Clear</button></div>}
              <button className="primary" disabled={busy}>Add provider</button>
            </form>
            <div className="providerAdminList">{adminProviders.map(p=><div className="providerAdminRow" key={p.id}>
              <div className="adminRowLeft"><ProviderLogo src={p.logo_url} name={p.name} size="lg"/><div className="adminRowMeta"><b>{p.name} <span className="kindBadge">{p.kind==='exchange'?'Exchange':'Onramp'}</span></b><span>{p.website_url}</span><span>Network: {p.network||'Not set'} · Wallet: {p.wallet_address||'Not set'}</span><label className="logoUpload">Set logo<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={e=>updateProviderLogo(p,e.target.files?.[0])}/></label></div></div>
              <button className="secondaryBtn" onClick={()=>toggleCryptoProvider(p)}>{p.enabled?'Disable':'Enable'}</button>
            </div>)}</div>
            <p className="tiny muted">For Alchemy Pay, use its merchant-issued app ID and signed Page Integration URL or implement its server API. Do not paste app secrets into the browser. Generic providers require a server-side webhook/API adapter before automatic paid status is safe.</p>
          </section>
        </>}
        {view==='account' && <>
          <div className="returnBar">
            <div style={{display:'flex',alignItems:'center',gap:12}}>
              <button className="returnBtn" onClick={()=>setView('overview')}><ArrowLeft size={15}/> Return to overview</button>
              <h1 className="pageTitle">Account settings</h1>
            </div>
          </div>
          <div className="columns">
            <section className="panel">
              <div className="panelTitle"><div><div className="eyebrow">PROFILE</div><h2>Signed in as</h2></div><span className="roundIcon"><ShieldCheck size={18}/></span></div>
              <div className="profileBlock"><div className="avatar" style={{width:48,height:48,fontSize:18}}>{user?.email?.[0]?.toUpperCase()||'P'}</div><div><b style={{fontSize:14}}>{user?.email||'PAYCOM user'}</b><span style={{display:'block',fontSize:11,color:'var(--muted)',marginTop:3}}>Merchant account</span></div></div>
              <button className="secondaryBtn" style={{marginTop:18}} onClick={logout}><LogOut size={14} style={{verticalAlign:'-2px',marginRight:6}}/>Sign out</button>
            </section>
            <section className="panel">
              <div className="panelTitle"><div><div className="eyebrow">SECURITY</div><h2>Change password</h2></div></div>
              <form onSubmit={submitChangePassword} className="stack">
                <label>Current password<input type="password" required value={curPw} onChange={e=>setCurPw(e.target.value)} placeholder="Your current password"/></label>
                <label>New password<input type="password" minLength="10" required value={newPw} onChange={e=>setNewPw(e.target.value)} placeholder="At least 10 characters"/></label>
                <label>Confirm new password<input type="password" minLength="10" required value={confirmPw} onChange={e=>setConfirmPw(e.target.value)} placeholder="Re-enter new password"/></label>
                <button className="primary" disabled={busy}>{busy?'Updating…':'Change password'}</button>
              </form>
              {pwError&&<div className="alert error" style={{marginTop:14,marginBottom:0}}>{pwError}</div>}
              {pwNotice&&<div className="alert success" style={{marginTop:14,marginBottom:0}}>{pwNotice}</div>}
              <p className="tiny muted" style={{marginTop:12}}>Passwords are hashed with bcrypt. You stay signed in after changing your password.</p>
            </section>
          </div>
        </>}
        <div className="footnote"><ShieldCheck size={15}/> PAYCOM verifies payments with the provider before marking an order as paid. <span>·</span> No secret keys are stored on this device.</div>
      </div>
    </main>
    {adminSlipModal}
  </div>;
}
function Brand(){return <div className="brand"><div className="brandMark"><Link2 size={21}/></div><span>PAY<span>COM</span></span></div>}
