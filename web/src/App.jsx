import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, Wallet, Link2, Plus, ShieldCheck, Clock3, CheckCircle2, Copy, LogOut, CreditCard, Menu, X } from 'lucide-react';

const API = import.meta.env.VITE_API_URL || 'http://localhost:4000';
const money = kobo => new Intl.NumberFormat('en-NG',{style:'currency',currency:'NGN',maximumFractionDigits:2}).format((kobo||0)/100);
const date = value => new Date(value).toLocaleDateString('en-NG',{day:'numeric',month:'short',year:'numeric'});
const appUrl = import.meta.env.VITE_PUBLIC_APP_URL || window.location.origin;

export default function App(){
  const [token,setToken] = useState(localStorage.getItem('paylink_token')||'');
  const [user,setUser] = useState(null);
  const [orders,setOrders] = useState([]);
  const [authMode,setAuthMode] = useState('login');
  const [email,setEmail] = useState('');
  const [password,setPassword] = useState('');
  const [description,setDescription] = useState('');
  const [amount,setAmount] = useState('');
  const [provider,setProvider] = useState('paystack');
  const [payerEmail,setPayerEmail] = useState('');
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
  const routeOrderId = window.location.pathname.match(/^\/pay\/([^/]+)/)?.[1];

  const request = async (path, options={}) => {
    const response = await fetch(`${API}${path}`,{...options,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{ }),...(options.headers||{})}});
    const data = await response.json().catch(()=>({}));
    if(!response.ok) throw new Error(data.error||'Request failed');
    return data;
  };
  const refresh = async () => { if(!token)return; try { const [me,list,cp]=await Promise.all([request('/api/me'),request('/api/orders'),fetch(`${API}/api/crypto-providers`).then(r=>r.json())]);setUser(me.user);setOrders(list.orders);setCryptoProviders(cp.providers||[]); } catch(e){setError(e.message); if(e.message.includes('sign in'))logout();} };
  useEffect(()=>{refresh()},[token]);
  useEffect(()=>{fetch(`${API}/api/crypto-providers`).then(r=>r.json()).then(d=>setCryptoProviders(d.providers||[])).catch(()=>{});},[]);

  useEffect(()=>{
    const params=new URLSearchParams(window.location.search);
    const reference=params.get('reference')||params.get('tx_ref');
    const prov=params.has('transaction_id')||params.has('tx_ref')?'flutterwave':'paystack';
    if(reference){
      fetch(`${API}/api/payments/verify-public`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({reference,provider:prov})})
        .then(async r=>{const d=await r.json();if(!r.ok)throw new Error(d.error||'Verification failed');return d;})
        .then(r=>{setNotice(r.verified?'Payment confirmed. Your order is paid.':'Payment is not yet confirmed. Please refresh in a moment.');if(token)refresh();})
        .catch(e=>setError(e.message));
      window.history.replaceState({},'', window.location.pathname);
    }
  },[token]);
  const paidTotal = useMemo(()=>orders.filter(o=>o.status==='paid').reduce((n,o)=>n+o.amountKobo,0),[orders]);
  const pending = orders.filter(o=>o.status!=='paid').length;

  function logout(){localStorage.removeItem('paylink_token');setToken('');setUser(null);setOrders([]);}
  async function authenticate(e){
    e.preventDefault();setBusy(true);setError('');try{const data=await request(`/api/auth/${authMode==='login'?'login':'register'}`,{method:'POST',body:JSON.stringify({email,password})});localStorage.setItem('paylink_token',data.token);setToken(data.token);setPassword('');}catch(e){setError(e.message)}finally{setBusy(false)}
  }
  async function createOrder(e){
    e.preventDefault();setBusy(true);setError('');try{await request('/api/orders',{method:'POST',body:JSON.stringify({description,amountNaira:Number(amount)})});setDescription('');setAmount('');setNotice('Payment request created.');await refresh();}catch(e){setError(e.message)}finally{setBusy(false)}
  }
  async function pay(order,chosen=provider){
    setBusy(true);setError('');try{const data=await request(`/api/orders/${order.id}/checkout`,{method:'POST',body:JSON.stringify({provider:chosen})});window.location.assign(data.checkoutUrl);}catch(e){setError(e.message);setBusy(false)}
  }
  async function payPublic(orderId){
    setBusy(true);setError('');
    try{
      const r=await fetch(`${API}/api/public/orders/${orderId}/checkout`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({provider,email:payerEmail})});
      const data=await r.json();if(!r.ok)throw new Error(data.error||'Could not start checkout.');
      window.location.assign(data.checkoutUrl);
    }catch(e){setError(e.message);setBusy(false)}
  }

  async function loadAdminProviders(){try{const d=await request('/api/admin/crypto-providers');setAdminProviders(d.providers||[]);setAdminOpen(true);setError('')}catch(e){setError(e.message)}}
  async function addCryptoProvider(e){
    e.preventDefault();setBusy(true);setError('');
    try{await request('/api/admin/crypto-providers',{method:'POST',body:JSON.stringify({name:providerName,websiteUrl:providerWebsite,checkoutUrlTemplate:providerTemplate,walletAddress:providerWallet,network:providerNetwork,displayMode:'auto',enabled:true})});setProviderName('');setProviderWebsite('');setProviderTemplate('');setProviderWallet('');setProviderNetwork('');await loadAdminProviders();const d=await fetch(`${API}/api/crypto-providers`).then(r=>r.json());setCryptoProviders(d.providers||[]);setNotice('Crypto provider added.');}
    catch(e){setError(e.message)}finally{setBusy(false)}
  }
  async function toggleCryptoProvider(p){try{await request(`/api/admin/crypto-providers/${p.id}`,{method:'PATCH',body:JSON.stringify({enabled:!p.enabled})});await loadAdminProviders();const d=await fetch(`${API}/api/crypto-providers`).then(r=>r.json());setCryptoProviders(d.providers||[])}catch(e){setError(e.message)}}
  async function startCryptoCheckout(order,providerId){
    setBusy(true);setError('');
    try{
      const r=await fetch(`${API}/api/public/orders/${order.id}/crypto/${providerId}/checkout`,{method:'POST'});
      const d=await r.json();if(!r.ok)throw new Error(d.error||'Unable to open crypto checkout.');
      window.location.assign(`/checkout/${order.id}?provider=${encodeURIComponent(d.provider)}&url=${encodeURIComponent(d.checkoutUrl)}&ref=${encodeURIComponent(d.reference)}`);
    }catch(e){setError(e.message);setBusy(false)}
  }
  async function openPublicOrder(id){
    try{const r=await fetch(`${API}/api/orders/${id}`);const d=await r.json();if(!r.ok)throw new Error(d.error);setSelected(d.order);}catch(e){setError(e.message)}
  }
  useEffect(()=>{if(routeOrderId)openPublicOrder(routeOrderId)},[]);
  const share = async order => {
    const url=`${appUrl}/pay/${order.id}`;
    const text=`Payment request: ${order.description} — ${money(order.amountKobo)}\nPay securely: ${url}`;
    if(navigator.share){try{await navigator.share({title:'Pay with PayLink',text,url})}catch{}}
    else {await navigator.clipboard.writeText(text);setNotice('Payment link copied. Paste it into WhatsApp.')}
  };

  const checkoutMatch=window.location.pathname.match(/^\/checkout\/([^/]+)/);
  if(checkoutMatch){const url=new URLSearchParams(window.location.search).get('url');const providerName=new URLSearchParams(window.location.search).get('provider')||'Crypto provider';return <div className="checkoutShell"><header className="checkoutBar"><button className="iconBtn" onClick={()=>window.location.assign(`/pay/${checkoutMatch[1]}`)}>← Back to order</button><b>{providerName} checkout</b><span className="secureTag"><ShieldCheck size={14}/> Secure provider page</span></header>{url&&url.startsWith('https://')?<iframe className="checkoutFrame" title={`${providerName} checkout`} src={url} referrerPolicy="no-referrer" allow="payment *; clipboard-read; clipboard-write; camera; microphone" sandbox="allow-forms allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation"/>:<div className="alert error">The configured checkout URL is invalid.</div>}<div className="checkoutFooter">Checkout is provided by {providerName}. Do not close this tab until the provider finishes.</div></div>}
  if(routeOrderId && selected) return <div className="publicPage"><Brand/><div className="publicCard"><div className="successIcon"><CreditCard/></div><div className="eyebrow">SECURE PAYMENT REQUEST</div><h1>{selected.description}</h1><div className="bigAmount">{money(selected.amountKobo)}</div><p className="muted">Order #{selected.id} · {selected.status==='paid'?'Paid':'Awaiting payment'}</p>{selected.status==='paid'?<div className="alert success">This order has already been paid.</div>:<><label className="payerLabel">Your email address<input type="email" value={payerEmail} onChange={e=>setPayerEmail(e.target.value)} placeholder="you@example.com" required/></label><p>Choose a secure checkout provider:</p><div className="providerChoices"><button className={provider==='paystack'?'chosen':''} onClick={()=>setProvider('paystack')}>Paystack</button><button className={provider==='flutterwave'?'chosen':''} onClick={()=>setProvider('flutterwave')}>Flutterwave</button></div><button className="primary full" disabled={busy||!payerEmail.includes('@')} onClick={()=>payPublic(selected.id)}>{busy?'Preparing secure checkout…':'Continue to payment'}</button>{cryptoProviders.length>0&&<><div className="cryptoDivider">OR PAY WITH CRYPTO</div>{cryptoProviders.map(p=><button key={p.id} className="cryptoProviderBtn" disabled={busy} onClick={()=>startCryptoCheckout(selected,p.id)}><span>{p.name}<small>{p.network} · {p.wallet_address ? `${p.wallet_address.slice(0,9)}…${p.wallet_address.slice(-6)}` : 'Wallet not configured'}</small></span><ArrowUpRight size={16}/></button>)}</>}<p className="tiny muted">Crypto website checkouts open inside PayLink when the provider permits embedding. A website checkout alone does not prove payment; PayLink keeps the order pending until a trusted provider confirmation or administrator reconciliation is implemented.</p></>}{(error||notice)&&<div className={`alert ${error?'error':'success'}`}>{error||notice}</div>}</div></div>;

  if(!token) return <div className="authShell"><div className="authCard"><Brand/><div className="eyebrow">PAYMENTS, MADE SIMPLE</div><h1>{authMode==='login'?'Welcome back':'Create your PayLink account'}</h1><p className="muted">Create payment requests and share secure checkout links with customers.</p><form onSubmit={authenticate} className="stack"><label>Email address<input type="email" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@example.com"/></label><label>Password<input type="password" minLength="10" required value={password} onChange={e=>setPassword(e.target.value)} placeholder="At least 10 characters"/></label><button className="primary full" disabled={busy}>{busy?'Please wait…':authMode==='login'?'Sign in':'Create account'}</button></form>{error&&<div className="alert error">{error}</div>}<p className="switch">{authMode==='login'?"New to PayLink?":"Already have an account?"} <button onClick={()=>setAuthMode(authMode==='login'?'register':'login')}>{authMode==='login'?'Create an account':'Sign in'}</button></p><div className="secure"><ShieldCheck size={15}/> Your payment credentials are handled securely.</div></div></div>;



  return <div className="appShell"><aside className={`sidebar ${mobileMenu?'show':''}`}><Brand/><div className="navLabel">WORKSPACE</div><div className="navItem active"><Wallet size={17}/> Overview</div><div className="navItem"><Link2 size={17}/> Payment links</div><div className="navBottom"><div className="avatar">{user?.email?.[0]?.toUpperCase()||'P'}</div><div className="userInfo"><b>{user?.email||'PayLink user'}</b><span>Merchant account</span></div><button className="iconBtn" onClick={logout} title="Sign out"><LogOut size={17}/></button></div></aside>
  <main className="main"><header className="topbar"><button className="iconBtn mobileOnly" onClick={()=>setMobileMenu(!mobileMenu)}>{mobileMenu?<X/>:<Menu/>}</button><div><span className="muted">Workspace /</span> Overview</div><div className="topRight"><span className="liveDot"/> Secure workspace</div></header>
  <div className="content"><div className="welcome"><div><div className="eyebrow">YOUR BUSINESS AT A GLANCE</div><h1>Good to see you.</h1><p className="muted">Create a payment request and let customers pay from a link.</p></div><div className="welcomeActions"><button className="secondaryBtn" onClick={loadAdminProviders}>Crypto provider settings</button><div className="dateTag"><Clock3 size={15}/> {new Date().toLocaleDateString('en-NG',{weekday:'short',day:'numeric',month:'short'})}</div></div></div>
  {(notice||error)&&<div className={`alert ${error?'error':'success'}`}>{error||notice}<button onClick={()=>{setError('');setNotice('')}}>×</button></div>}
  {adminOpen&&<section className="panel adminPanel"><div className="panelTitle"><div><div className="eyebrow">ADMINISTRATION</div><h2>Crypto payment providers</h2></div><button className="iconBtn" onClick={()=>setAdminOpen(false)}>×</button></div><p className="muted adminHint">Only the email configured as ADMIN_EMAIL on the API server can manage providers. Use a provider's approved hosted checkout URL. Templates support {`{order_id}`}, {`{amount}`}, {`{currency}`}, {`{reference}`}, {`{wallet_address}`}, {`{network}`} and {`{return_url}`}. Only use placeholders supported by your provider.</p><form className="adminForm" onSubmit={addCryptoProvider}><input required placeholder="Provider name (e.g. Alchemy Pay)" value={providerName} onChange={e=>setProviderName(e.target.value)}/><input required type="url" placeholder="Official HTTPS website URL" value={providerWebsite} onChange={e=>setProviderWebsite(e.target.value)}/><input required type="url" placeholder="HTTPS checkout URL template" value={providerTemplate} onChange={e=>setProviderTemplate(e.target.value)}/><input required placeholder="Receiving wallet address" value={providerWallet} onChange={e=>setProviderWallet(e.target.value)}/><input required placeholder="Blockchain/network (e.g. Ethereum, TRON, BNB Smart Chain)" value={providerNetwork} onChange={e=>setProviderNetwork(e.target.value)}/><button className="primary" disabled={busy}>Add provider</button></form><div className="providerAdminList">{adminProviders.map(p=><div className="providerAdminRow" key={p.id}><div><b>{p.name}</b><span>{p.website_url}</span><span>Network: {p.network||'Not set'} · Wallet: {p.wallet_address||'Not set'}</span></div><button className="secondaryBtn" onClick={()=>toggleCryptoProvider(p)}>{p.enabled?'Disable':'Enable'}</button></div>)}</div><p className="tiny muted">For Alchemy Pay, use its merchant-issued app ID and signed Page Integration URL or implement its server API. Do not paste app secrets into the browser. Generic providers require a server-side webhook/API adapter before automatic paid status is safe.</p></section>}
  <div className="stats"><div className="statCard"><div className="statHead">PAID ORDERS <CheckCircle2 size={17}/></div><strong>{money(paidTotal)}</strong><span className="statFoot">Confirmed payments</span></div><div className="statCard"><div className="statHead">TOTAL REQUESTS <Link2 size={17}/></div><strong>{orders.length}</strong><span className="statFoot">All created orders</span></div><div className="statCard"><div className="statHead">AWAITING PAYMENT <Clock3 size={17}/></div><strong>{pending}</strong><span className="statFoot">Pending orders</span></div></div>
  <div className="columns"><section className="panel createPanel"><div className="panelTitle"><div><div className="eyebrow">NEW REQUEST</div><h2>Create payment link</h2></div><span className="roundIcon"><Plus/></span></div><form onSubmit={createOrder} className="stack"><label>What is this payment for?<input value={description} onChange={e=>setDescription(e.target.value)} required minLength="2" maxLength="120" placeholder="e.g. Website design deposit"/></label><label>Amount (NGN)<div className="amountInput"><span>₦</span><input type="number" min="1" step="0.01" value={amount} onChange={e=>setAmount(e.target.value)} required placeholder="25,000.00"/></div></label><button className="primary" disabled={busy}><Plus size={17}/> Create payment request</button></form><div className="hint"><ShieldCheck size={16}/> Your checkout is hosted by the selected payment provider.</div></section>
  <section className="panel"><div className="panelTitle"><div><div className="eyebrow">RECENT ACTIVITY</div><h2>Your payment requests</h2></div><span className="countPill">{orders.length} total</span></div>{orders.length===0?<div className="empty"><div className="emptyIcon"><Link2/></div><b>No payment requests yet</b><span>Create your first link to get started.</span></div>:<div className="orderList">{orders.map(o=><div className="orderRow" key={o.id}><div className="orderSymbol"><CreditCard size={18}/></div><div className="orderDetails"><b>{o.description}</b><span>#{o.id} · {date(o.createdAt)}</span></div><div className="orderAmount"><b>{money(o.amountKobo)}</b><span className={o.status==='paid'?'paid':'pending'}>{o.status==='paid'?'Paid':'Pending'}</span></div><div className="orderActions"><button className="iconBtn" title="Share link" onClick={()=>share(o)}><ArrowUpRight size={17}/></button><button className="iconBtn" title="Copy link" onClick={()=>{navigator.clipboard.writeText(`${appUrl}/pay/${o.id}`);setNotice('Payment link copied.')}}><Copy size={16}/></button></div></div>)}</div>}</section></div>
  <div className="footnote"><ShieldCheck size={15}/> PayLink verifies payments with the provider before marking an order as paid. <span>·</span> No secret keys are stored on this device.</div>
  </div></main></div>
}
function Brand(){return <div className="brand"><div className="brandMark"><Link2 size={21}/></div><span>pay<span>link</span></span></div>}
