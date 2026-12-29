import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { getToken, type Api, type AppName } from './api';
import { Icon } from './brand';
import { IN_APP } from './inapp';

type Alert = { id: string; title: string; body: string; path: string };
type Mode = 'off' | 'instant' | 'periodic' | 'blocked' | 'failed';
type Controls = { mode: Mode; busy: boolean; change: (enable: boolean) => void };
const ControlsContext = createContext<Controls | null>(null);
declare global {
  interface Window { LevaGoAlerts?: { postMessage: (data: string) => void } }
}

function bridge(app: AppName, action: string, data = {}) {
  window.LevaGoAlerts?.postMessage(JSON.stringify({ action, app, ...data }));
}

function androidPermission(app: AppName, ask: boolean) {
  return new Promise<{ allowed: boolean; token: string | null }>((resolve, reject) => {
    const end = () => {
      window.removeEventListener('levago:permission', receive);
      clearTimeout(timeout);
    };
    function receive(e: Event) {
      const result = (e as CustomEvent).detail;
      if (result?.app !== app) return;
      end();
      resolve(result);
    }
    const timeout = setTimeout(() => { end(); reject(new Error('Sem resposta do Android')); }, 30000);
    window.addEventListener('levago:permission', receive);
    bridge(app,'permission',{ ask });
  });
}

function read(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function save(key: string, value: string) {
  try { localStorage.setItem(key,value); } catch { /* o aviso continua na sessão actual */ }
}

export function AlertSettings() {
  const settings = useContext(ControlsContext);
  if (!settings) return null;
  const { mode, busy, change } = settings;
  const active = mode === 'instant' || mode === 'periodic';
  const help = {
    off: 'Receba alertas mesmo com a aplicação fechada.',
    instant: 'Avisos activos neste dispositivo.',
    periodic: 'Com a aplicação fechada, os avisos podem demorar.',
    blocked: 'Permita as notificações nas definições do dispositivo.',
    failed: 'Não foi possível activar. Volte a tentar com rede.',
  };
  return <div className="order-alert-setting">
    <Icon name="bell" size={20} />
    <div><strong>Avisos de encomendas</strong><small>{help[mode]}</small></div>
    <button type="button" disabled={busy} aria-pressed={active} onClick={() => change(!active)}>
      {busy ? 'Aguarde…' : active ? 'Desactivar' : 'Activar'}
    </button>
  </div>;
}

type Props = { client: Api; app: AppName; user: string; children: ReactNode };
export function OrderAlerts({ client, app, user, children }: Props) {
  const native = Boolean(window.LevaGoAlerts);
  const supported = native || (!IN_APP && import.meta.env.PROD && 'serviceWorker' in navigator &&
    'PushManager' in window && 'Notification' in window);
  const storage = 'levago.avisos.' + app + '.' + user;
  const [mode,setMode] = useState<Mode>('off');
  const [busy,setBusy] = useState(false);
  const [queue,setQueue] = useState<Alert[]>([]);
  const operation = useRef(0);
  const seen = useRef(new Set((read(storage+'.seen') ?? '').split(',').filter(Boolean)));

  const change = useCallback(async (enable: boolean, ask = true) => {
    const count = ++operation.current;
    const token = getToken(app);
    const valid = () => !!token && token === getToken(app) && count === operation.current;
    setBusy(true);
    try {
      if (!enable) {
        await client.post('/alerts/disable');
        if (!valid()) return;
        bridge(app,'configure',{ key:'' });
        save(storage,'');
        setMode('off');
        return;
      }
      const key = read(storage) || crypto.randomUUID();
      let body;
      if (native) {
        const result = await androidPermission(app,ask);
        if (!valid()) return;
        if (!result.allowed) { setMode('blocked'); return; }
        body = { key,transport:'android',address:result.token ?? '' };
      } else {
        const permission = ask ? await Notification.requestPermission() : Notification.permission;
        if (!valid()) return;
        if (permission !== 'granted') { setMode('blocked'); return; }
        const registration = await navigator.serviceWorker.ready;
        const { publicKey } = await client.get('/alerts/web-key');
        const subscription = await registration.pushManager.getSubscription() ??
          await registration.pushManager.subscribe({ userVisibleOnly:true,applicationServerKey:publicKey });
        body = { key,transport:'web',address:subscription.endpoint,...subscription.toJSON().keys };
      }
      if (!valid()) return;
      const { instant } = await client.post('/alerts/register',body);
      if (!valid()) return;
      save(storage,key);
      if (native) bridge(app,'configure',{ key });
      setMode(instant ? 'instant' : 'periodic');
    } catch {
      if (valid()) setMode('failed');
    } finally {
      if (valid()) setBusy(false);
    }
  },[app,client,native,storage]);

  useEffect(() => {
    if (supported && read(storage)) void change(true,false);
    return () => { operation.current++; };
  },[change,storage,supported]);

  useEffect(() => {
    let stopped = false;
    let loading = false;
    async function refresh() {
      if (loading || document.hidden || !navigator.onLine) return;
      loading = true;
      const token = getToken(app);
      try {
        const items = await client.get<Alert[]>('/alerts');
        if (stopped || !token || token !== getToken(app) || !Array.isArray(items)) return;
        const current = new Set(items.map(item=>item.id));
        const fresh = items.filter(item => !seen.current.has(item.id));
        for (const item of fresh) seen.current.add(item.id);
        if (fresh.length) {
          seen.current = new Set([...seen.current].slice(-300));
          save(storage+'.seen',[...seen.current].join(','));
        }
        if (native && (mode==='instant' || mode==='periodic') && fresh.length) bridge(app,'sync');
        // Quando o sistema mostra o aviso, não sobrepor outro cartão no mesmo ecrã.
        const system = mode==='instant' || (native && mode==='periodic');
        setQueue(previous => system ? [] : [...previous.filter(item => current.has(item.id)), ...fresh.reverse()]);
      } catch { /* Tentar de novo quando houver rede. */ }
      finally { loading = false; }
    }
    void refresh();
    const timer = setInterval(refresh,12000);
    window.addEventListener('online',refresh);
    window.addEventListener('focus',refresh);
    document.addEventListener('visibilitychange',refresh);
    return () => {
      stopped = true;
      clearInterval(timer);
      window.removeEventListener('online',refresh);
      window.removeEventListener('focus',refresh);
      document.removeEventListener('visibilitychange',refresh);
    };
  },[app,client,native,storage,mode]);

  const item = queue[0];
  const dismiss = useCallback(() => setQueue(q=>q.slice(1)),[]);
  useEffect(() => {
    if (!item) return;
    const timeout = setTimeout(dismiss,9000);
    return () => clearTimeout(timeout);
  }, [item,dismiss]);

  return <ControlsContext.Provider value={supported ? { mode,busy,change } : null}>
    {children}
    {item && <div className="order-alert" role="status" aria-live="polite">
      <Icon name="bell" />
      <Link to={item.path} onClick={dismiss}><strong>{item.title}</strong><span>{item.body}</span></Link>
      <button type="button" aria-label="Fechar aviso" onClick={dismiss}>×</button>
    </div>}
  </ControlsContext.Provider>;
}
