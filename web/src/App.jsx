import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, Wallet, Link2, Plus, ShieldCheck, Clock3, CheckCircle2, Copy, Check, LogOut, CreditCard, Menu, X, ChevronDown } from 'lucide-react';

const API = import.meta.env.VITE_API_URL || 'http://localhost:4000';
const FALLBACK_CURRENCIES = ['NGN','USD','GHS','KES','ZAR','EUR','GBP','CAD','AUD','JPY','XOF','EGP','INR','AED','TRY','CNY'];
const money = (kobo, currency='NGN') => {
  const code = (currency || 'NGN').toUpperCase();
  const value = (kobo || 0) / 100;
  try { return new Intl.NumberFormat('en-NG',{style:'currency',currency:code,maximumFractionDigits:2}).format(value); }
  catch { return `${code} ${value.toFixed(2)}`; }
};
const date = value => new Date(value).toLocaleDateString('en-NG',{day:'numeric',month:'short',year:'numeric'});
const appUrl = import.meta.env.VITE_PUBLIC_APP_URL || window.location.origin;
const shortWallet = w => w ? `${w.slice(0,9)}…${w.slice(-6)}` : 'Wallet not configured';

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
  const routeOrderId = window.location.pathname.match(/^\/pay\/([^/]+)/)?.[1];
  const checkoutMatch = window.location.pathname.match(/^\/checkout\/([^/]+)/);

  const request = async (path, options={}) => {
    const response = await fetch(`${API}${path}`,{...options,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{ }),...(options.headers||{})}});
    const data = await response.json().catch(()=>({}));
    if(!response.ok) throw new Error(data.error||'Request failed');
    return data;
  };
  const refresh = async () => { if(!token)return; try { const [me,list,cp]=await Promise.all([request('/api/me'),request('/api/orders'),fetch(`${API}/api/crypto-providers`).then(r=>r.json())]);setUser(me.user);setOrders(list.orders);setCryptoProviders(cp.providers||[]); } catch(e){setError(e.message); if(e.message.includes('sign in'))logout();} };
  useEffect(()=>{refresh()},[token]);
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

  function logout(){localStorage.removeItem('paylink_token');setToken('');setUser(null);setOrders([]);}
  async function authenticate(e){
    e.preventDefault();setBusy(true);setError('');try{const data=await request(`/api/auth/${authMode==='login'?'login':'register'}`,{method:'POST',body:JSON.stringify({email,password})});localStorage.setItem('paylink_token',data.token);setToken(data.token);setPassword('');}catch(e){setError(e.message)}finally{setBusy(false)}
  }
  const orderCurrency = currency==='__custom' ? customCurrency.trim().toUpperCase() : currency;
  async function createOrder(e){
    e.preventDefault();setBusy(true);setError('');
    if(!/^[A-Z]{3}$/.test(orderCurrency)){setError('Enter a valid 3-letter currency code.');setBusy(false);return;}
    try{await request('/api/orders',{method:'POST',body:JSON.stringify({description,amount:Number(amount),currency:orderCurrency})});setDescription('');setAmount('');setNotice(`Payment request created in ${orderCurrency}.`);await refresh();}catch(e){setError(e.message)}finally{setBusy(false)}
  }
  async function loadAdminProviders(){try{const d=await request('/api/admin/crypto-providers');setAdminProviders(d.providers||[]);setAdminOpen(true);setError('')}catch(e){setError(e.message)}}
  async function addCryptoProvider(e){
    e.preventDefault();setBusy(true);setError('');
    try{await request('/api/admin/crypto-providers',{method:'POST',body:JSON.stringify({name:providerName,websiteUrl:providerWebsite,checkoutUrlTemplate:providerTemplate,walletAddress:providerWallet,network:providerNetwork,displayMode:'auto',enabled:true})});setProviderName('');setProviderWebsite('');setProviderTemplate('');setProviderWallet('');setProviderNetwork('');await loadAdminProviders();const d=await fetch(`${API}/api/crypto-providers`).then(r=>r.json());setCryptoProviders(d.providers||[]);setNotice('Crypto provider added.');}
    catch(e){setError(e.message)}finally{setBusy(false)}
  }
  async function toggleCryptoProvider(p){try{await request(`/api/admin/crypto-providers/${p.id}`,{method:'PATCH',body:JSON.stringify({enabled:!p.enabled})});await loadAdminProviders();const d=await fetch(`${API}/api/crypto-providers`).then(r=>r.json());setCryptoProviders(d.providers||[])}catch(e){setError(e.message)}}
  async function startCryptoCheckout(order,providerId){
    if(!providerId){setError('Select a payment provider first.');return;}
    setBusy(true);setError('');
    try{
      const r=await fetch(`${API}/api/public/orders/${order.id}/crypto/${providerId}/checkout`,{method:'POST'});
      const d=await r.json();if(!r.ok)throw new Error(d.error||'Unable to open crypto checkout.');
      const prov=cryptoProviders.find(p=>p.id===providerId);
      const wallet=d.receivingWallet||prov?.wallet_address||'';
      const network=d.network||prov?.network||'';
      window.location.assign(`/checkout/${order.id}?provider=${encodeURIComponent(d.provider)}&url=${encodeURIComponent(d.checkoutUrl)}&ref=${encodeURIComponent(d.reference)}&wallet=${encodeURIComponent(wallet)}&network=${encodeURIComponent(network)}`);
    }catch(e){setError(e.message);setBusy(false)}
  }
  async function openPublicOrder(id){
    try{const r=await fetch(`${API}/api/orders/${id}`);const d=await r.json();if(!r.ok)throw new Error(d.error);setSelected(d.order);}catch(e){setError(e.message)}
  }
  useEffect(()=>{if(routeOrderId)openPublicOrder(routeOrderId)},[]);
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
    return <div className="checkoutShell">
      <header className="checkoutBar">
        <button className="backBtn" onClick={()=>window.location.assign(`/pay/${checkoutMatch[1]}`)}>← Back to order</button>
        <b>PAYCOM · {providerName} checkout</b>
        <span className="secureTag"><ShieldCheck size={14}/> Secure provider page</span>
      </header>
      <div className="checkoutFrameWrap">
        {url&&url.startsWith('https://')
          ?<iframe className="checkoutFrame" title={`${providerName} checkout`} src={url} referrerPolicy="no-referrer" allow="payment *; clipboard-read; clipboard-write; camera; microphone" sandbox="allow-forms allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation"/>
          :<div className="alert error">The configured checkout URL is invalid.</div>}
      </div>
      {wallet&&<div className="checkoutWallet">
        <div className="cwInfo">
          <b>RECEIVING WALLET {network?`· ${network}`:''}</b>
          <code>{wallet}</code>
          <span>Admin-configured address for {providerName}. Verify the network before sending funds.</span>
        </div>
        <CopyButton text={wallet} label="Copy address" copiedKey={copiedKey} setCopiedKey={setCopiedKey} id="checkout-wallet"/>
      </div>}
      <div className="checkoutFooter">Checkout is provided by {providerName}. Do not close this tab until the provider finishes.</div>
    </div>;
  }

  if(routeOrderId && selected) return <div className="publicPage">
    <Brand/>
    <div className="publicCard">
      <div className="successIcon"><CreditCard/></div>
      <div className="eyebrow">SECURE PAYMENT REQUEST</div>
      <h1>{selected.description}</h1>
      <div className="bigAmount">{money(selected.amountKobo, selected.currency)}</div>
      <p className="muted">Order #{selected.id} · {selected.status==='paid'?'Paid':'Awaiting payment'}</p>
      {selected.status==='paid'
        ? <div className="alert success">This order has already been paid.</div>
        : <>
          <p style={{marginTop:18}}>Choose a payment provider:</p>
          {cryptoProviders.length===0
            ? <div className="alert error" style={{textAlign:'left'}}>No payment provider is configured yet. Please contact the merchant.</div>
            : <div className="providerPicker">
                <button type="button" className="providerPickerBtn" onClick={()=>setPickerOpen(o=>!o)} aria-haspopup="listbox" aria-expanded={pickerOpen}>
                  {selectedProvider
                    ? <span><b>{selectedProvider.name}</b> — {selectedProvider.network || 'network not set'}</span>
                    : <span className="placeholder">Select a payment provider</span>}
                  <ChevronDown size={16}/>
                </button>
                {pickerOpen && <div className="providerMenu" role="listbox" aria-label="Payment providers">
                  {cryptoProviders.map(p=><button type="button" key={p.id} role="option" aria-selected={selectedProviderId===p.id} className={`providerOption ${selectedProviderId===p.id?'chosen':''}`} onClick={()=>{setSelectedProviderId(p.id);setPickerOpen(false);setError('');}}>
                    <input type="checkbox" readOnly checked={selectedProviderId===p.id} tabIndex={-1} aria-hidden="true"/>
                    <span className="optText"><b>{p.name}</b><small>{p.network || 'Network not set'} · {shortWallet(p.wallet_address)}</small></span>
                  </button>)}
                </div>}
              </div>}
          {selectedProvider && <WalletCard provider={selectedProvider} copiedKey={copiedKey} setCopiedKey={setCopiedKey} idPrefix="pay"/>}
          {cryptoProviders.length>0 && <button className="primary full" style={{marginTop:16}} disabled={busy||!selectedProviderId} onClick={()=>startCryptoCheckout(selected.id, selectedProviderId)}>{busy?'Preparing secure checkout…':'Continue to payment'}</button>}
          <p className="tiny muted" style={{marginTop:14}}>Crypto checkout opens the selected provider's hosted page inside PAYCOM. An order stays pending until the provider confirms payment. The receiving wallet shown is the merchant's admin-configured address on the stated network.</p>
        </>}
      {(error||notice)&&<div className={`alert ${error?'error':'success'}`}>{error||notice}</div>}
    </div>
  </div>;

  if(!token) return <div className="authShell"><div className="authCard"><Brand/>
    <div className="eyebrow">PAYMENTS, MADE SIMPLE</div>
    <h1>{authMode==='login'?'Welcome back':'Create your PAYCOM account'}</h1>
    <p className="muted">Create payment requests and share secure checkout links with customers.</p>
    <form onSubmit={authenticate} className="stack">
      <label>Email address<input type="email" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@example.com"/></label>
      <label>Password<input type="password" minLength="10" required value={password} onChange={e=>setPassword(e.target.value)} placeholder="At least 10 characters"/></label>
      <button className="primary full" disabled={busy}>{busy?'Please wait…':authMode==='login'?'Sign in':'Create account'}</button>
    </form>
    {error&&<div className="alert error">{error}</div>}
    <p className="switch">{authMode==='login'?"New to PAYCOM?":"Already have an account?"} <button onClick={()=>setAuthMode(authMode==='login'?'register':'login')}>{authMode==='login'?'Create an account':'Sign in'}</button></p>
    <div className="secure"><ShieldCheck size={15}/> Your payment credentials are handled securely.</div>
  </div></div>;

  return <div className="appShell">
    <aside className={`sidebar ${mobileMenu?'show':''}`}>
      <Brand/>
      <div className="navLabel">WORKSPACE</div>
      <div className="navItem active"><Wallet size={17}/> Overview</div>
      <div className="navItem"><Link2 size={17}/> Payment links</div>
      <div className="navBottom">
        <div className="avatar">{user?.email?.[0]?.toUpperCase()||'P'}</div>
        <div className="userInfo"><b>{user?.email||'PAYCOM user'}</b><span>Merchant account</span></div>
        <button className="iconBtn" onClick={logout} title="Sign out"><LogOut size={17}/></button>
      </div>
    </aside>
    <main className="main">
      <header className="topbar">
        <button className="iconBtn mobileOnly" onClick={()=>setMobileMenu(!mobileMenu)}>{mobileMenu?<X/>:<Menu/>}</button>
        <div><span className="muted">Workspace /</span> Overview</div>
        <div className="topRight"><span className="liveDot"/> Secure workspace</div>
      </header>
      <div className="content">
        <div className="welcome">
          <div><div className="eyebrow">YOUR BUSINESS AT A GLANCE</div><h1>Good to see you.</h1><p className="muted">Create a payment request and let customers pay from a link.</p></div>
          <div className="welcomeActions">
            <button className="secondaryBtn" onClick={loadAdminProviders}>Crypto provider settings</button>
            <div className="dateTag"><Clock3 size={15}/> {new Date().toLocaleDateString('en-NG',{weekday:'short',day:'numeric',month:'short'})}</div>
          </div>
        </div>
        {(notice||error)&&<div className={`alert ${error?'error':'success'}`}>{error||notice}<button onClick={()=>{setError('');setNotice('')}}>×</button></div>}
        {adminOpen&&<section className="panel adminPanel">
          <div className="panelTitle"><div><div className="eyebrow">ADMINISTRATION</div><h2>Crypto payment providers</h2></div><button className="iconBtn" onClick={()=>setAdminOpen(false)}>×</button></div>
          <p className="muted adminHint">Only the email configured as ADMIN_EMAIL on the API server can manage providers. Use a provider's approved hosted checkout URL. Templates support {`{order_id}`}, {`{amount}`}, {`{currency}`}, {`{reference}`}, {`{wallet_address}`}, {`{network}`} and {`{return_url}`}. Only use placeholders supported by your provider.</p>
          <form className="adminForm" onSubmit={addCryptoProvider}>
            <input required placeholder="Provider name (e.g. Alchemy Pay)" value={providerName} onChange={e=>setProviderName(e.target.value)}/>
            <input required type="url" placeholder="Official HTTPS website URL" value={providerWebsite} onChange={e=>setProviderWebsite(e.target.value)}/>
            <input required type="url" placeholder="HTTPS checkout URL template" value={providerTemplate} onChange={e=>setProviderTemplate(e.target.value)}/>
            <input required placeholder="Receiving wallet address" value={providerWallet} onChange={e=>setProviderWallet(e.target.value)}/>
            <input required placeholder="Blockchain/network (e.g. Ethereum, TRON, BNB Smart Chain)" value={providerNetwork} onChange={e=>setProviderNetwork(e.target.value)}/>
            <button className="primary" disabled={busy}>Add provider</button>
          </form>
          <div className="providerAdminList">{adminProviders.map(p=><div className="providerAdminRow" key={p.id}>
            <div><b>{p.name}</b><span>{p.website_url}</span><span>Network: {p.network||'Not set'} · Wallet: {p.wallet_address||'Not set'}</span></div>
            <button className="secondaryBtn" onClick={()=>toggleCryptoProvider(p)}>{p.enabled?'Disable':'Enable'}</button>
          </div>)}</div>
          <p className="tiny muted">For Alchemy Pay, use its merchant-issued app ID and signed Page Integration URL or implement its server API. Do not paste app secrets into the browser. Generic providers require a server-side webhook/API adapter before automatic paid status is safe.</p>
        </section>}
        <div className="stats">
          <div className="statCard"><div className="statHead">PAID ORDERS <CheckCircle2 size={17}/></div><strong>{paidDisplay}</strong><span className="statFoot">Confirmed payments</span></div>
          <div className="statCard"><div className="statHead">TOTAL REQUESTS <Link2 size={17}/></div><strong>{orders.length}</strong><span className="statFoot">All created orders</span></div>
          <div className="statCard"><div className="statHead">AWAITING PAYMENT <Clock3 size={17}/></div><strong>{pending}</strong><span className="statFoot">Pending orders</span></div>
        </div>
        <div className="columns">
          <section className="panel createPanel">
            <div className="panelTitle"><div><div className="eyebrow">NEW REQUEST</div><h2>Create payment link</h2></div><span className="roundIcon"><Plus/></span></div>
            <form onSubmit={createOrder} className="stack">
              <label>What is this payment for?<input value={description} onChange={e=>setDescription(e.target.value)} required minLength="2" maxLength="120" placeholder="e.g. Website design deposit"/></label>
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
            {orders.length===0?<div className="empty"><div className="emptyIcon"><Link2/></div><b>No payment requests yet</b><span>Create your first link to get started.</span></div>
            :<div className="orderList">{orders.map(o=><div className="orderRow" key={o.id}>
              <div className="orderSymbol"><CreditCard size={18}/></div>
              <div className="orderDetails"><b>{o.description}</b><span>#{o.id} · {date(o.createdAt)} · {o.currency}</span></div>
              <div className="orderAmount"><b>{money(o.amountKobo,o.currency)}</b><span className={o.status==='paid'?'paid':'pending'}>{o.status==='paid'?'Paid':'Pending'}</span></div>
              <div className="orderActions">
                <button className="iconBtn" title="Share link" onClick={()=>share(o)}><ArrowUpRight size={17}/></button>
                <button className="iconBtn" title="Copy link" onClick={()=>{navigator.clipboard.writeText(`${appUrl}/pay/${o.id}`);setNotice('Payment link copied.')}}><Copy size={16}/></button>
              </div>
            </div>)}</div>}
          </section>
        </div>
        <div className="footnote"><ShieldCheck size={15}/> PAYCOM verifies payments with the provider before marking an order as paid. <span>·</span> No secret keys are stored on this device.</div>
      </div>
    </main>
  </div>;
}
function Brand(){return <div className="brand"><div className="brandMark"><Link2 size={21}/></div><span>PAY<span>COM</span></span></div>}
