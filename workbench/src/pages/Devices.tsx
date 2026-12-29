import { useState } from 'react';
import {
  Check,
  Copy,
  Laptop,
  MonitorSmartphone,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  Tablet,
} from 'lucide-react';
import { devices, pairingCode } from '../demo';
import { useLiveAnnouncer } from '../../../shared/ui/LiveAnnouncer';

function DeviceGlyph({ platform }: { platform: string }) {
  if (platform.includes('Windows')) return <Laptop size={19} />;
  if (platform.includes('Android')) return <Tablet size={19} />;
  return <Smartphone size={19} />;
}

export default function Devices() {
  const { announce } = useLiveAnnouncer();
  const [revoked, setRevoked] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  const [code, setCode] = useState(pairingCode);

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      announce('配对码已复制', 'polite');
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  const refreshCode = () => {
    const next = String(Math.floor(100000 + Math.random() * 900000));
    setCode(next);
    announce('配对码已刷新', 'polite');
  };

  const activeCount = devices.length - revoked.length;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">
            <span className="eyebrow-dot" />
            设备与配对
          </span>
          <h1>设备与安全</h1>
          <p className="page-sub">一次性 6 位配对码，5 分钟内有效；吊销后设备令牌立即失效。</p>
        </div>
        <span className="pill ok">{activeCount} 台在用</span>
      </header>

      <section className="panel pairing-card">
        <div className="pairing-main">
          <span className="metric-label">当前配对码</span>
          <div className="pairing-digits" aria-label={`配对码 ${code}`}>
            {code.split('').map((digit, index) => (
              <span key={`${digit}-${index}`}>{digit}</span>
            ))}
          </div>
          <div className="pairing-actions">
            <button className="primary-button" onClick={copyCode}>
              {copied ? <Check size={15} /> : <Copy size={15} />}
              <span>{copied ? '已复制' : '复制配对码'}</span>
            </button>
            <button className="ghost-button" onClick={refreshCode}>
              <RefreshCw size={14} />
              <span>刷新配对码</span>
            </button>
          </div>
          <span className="metric-hint">演示数据 · 原型未连接真实控制面</span>
        </div>
        <div className="pairing-side">
          <div className="pairing-qr" aria-hidden="true">
            {Array.from({ length: 49 }, (_, index) => (
              <span key={index} className={(index * 7 + Number(code[index % 6])) % 3 === 0 ? 'on' : ''} />
            ))}
          </div>
          <div className="pairing-steps">
            <strong>在新设备上输入配对码</strong>
            <span>配对成功后交换设备公钥指纹，签发短期设备 Token。</span>
          </div>
        </div>
      </section>

      <section className="panel">
        <header className="panel-head">
          <div>
            <h2>设备矩阵</h2>
            <p className="panel-sub">支持远程吊销并下发缓存擦除指令。</p>
          </div>
          <span className="metric-hint">{activeCount} 台在用</span>
        </header>
        <div className="device-grid">
          {devices.map((device) => {
            const removed = revoked.includes(device.id);
            return (
              <article key={device.id} className={`device-card ${removed ? 'revoked' : ''}`}>
                <header className="device-card-head">
                  <span className="device-icon">
                    <DeviceGlyph platform={device.platform} />
                  </span>
                  <span className={`pill ${removed ? 'danger' : device.active ? 'ok' : 'neutral'}`}>
                    {removed ? '已吊销' : device.active ? '在线' : '离线'}
                  </span>
                </header>
                <div className="device-meta">
                  <strong>{device.name}</strong>
                  <span>{device.platform}</span>
                </div>
                <div className="device-foot">
                  <span className="device-seen">
                    <span className={`status-dot ${removed ? '' : device.active ? 'ok' : 'idle'}`} />
                    {removed ? '令牌已失效' : device.lastSeen}
                  </span>
                  <button
                    className="ghost-button danger"
                    disabled={removed}
                    onClick={() => {
                      setRevoked((current) => [...current, device.id]);
                      announce(`已吊销设备 ${device.name}`, 'polite');
                    }}
                  >
                    <ShieldOff size={14} />
                    <span>吊销</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="panel security-note">
        <span className="security-icon">
          <ShieldCheck size={18} />
        </span>
        <div>
          <strong>控制面只保存设备公钥指纹与配置版本</strong>
          <p>
            吊销设备后广播 <code>DEVICE_REVOKED</code>；若设备在线，会同时收到缓存擦除指令。笔记正文始终不经过官方控制面。
          </p>
        </div>
        <MonitorSmartphone size={18} />
      </section>
    </div>
  );
}
