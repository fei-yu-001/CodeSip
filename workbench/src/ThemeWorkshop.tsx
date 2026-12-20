import { Check, RotateCcw, X } from 'lucide-react';
import { defaultTheme, wallpapers, type ThemeSettings } from './theme';

interface Props {
  theme: ThemeSettings;
  onChange: (theme: ThemeSettings) => void;
  onClose: () => void;
}

export default function ThemeWorkshop({ theme, onChange, onClose }: Props) {
  return (
    <aside className="workshop glass" aria-label="主题工坊">
      <header className="workshop-head">
        <div>
          <span className="workshop-kicker">外观</span>
          <h2>主题工坊</h2>
        </div>
        <button className="icon-button" onClick={onClose} aria-label="关闭主题工坊">
          <X size={16} />
        </button>
      </header>
      <section className="workshop-section">
        <h3>
          壁纸 <span className="value">{wallpapers.find((item) => item.url === theme.wallpaper)?.label}</span>
        </h3>
        <div className="wallpaper-grid">
          {wallpapers.map((item) => (
            <button
              key={item.id}
              className={`wallpaper-tile ${theme.wallpaper === item.url ? 'selected' : ''}`}
              onClick={() => onChange({ ...theme, wallpaper: item.url })}
              aria-label={item.label}
              title={item.label}
            >
              <span className="wallpaper-thumb" style={{ backgroundImage: `url("${item.url}")` }} />
              <span className="wallpaper-name">{item.label}</span>
              {theme.wallpaper === item.url && (
                <span className="wallpaper-check">
                  <Check size={12} />
                </span>
              )}
            </button>
          ))}
        </div>
      </section>
      <section className="workshop-section">
        <h3>
          外框模糊 <span className="value">{theme.blur}px</span>
        </h3>
        <input
          type="range"
          min={0}
          max={48}
          step={1}
          value={theme.blur}
          onChange={(event) => onChange({ ...theme, blur: Number(event.target.value) })}
          aria-label="外框模糊"
        />
        <div className="range-scale">
          <span>清晰</span>
          <span>柔焦</span>
        </div>
      </section>
      <section className="workshop-section">
        <h3>
          纸纹强度 <span className="value">{Math.round(theme.grain * 100)}%</span>
        </h3>
        <input
          type="range"
          min={0}
          max={0.3}
          step={0.01}
          value={theme.grain}
          onChange={(event) => onChange({ ...theme, grain: Number(event.target.value) })}
          aria-label="纸纹强度"
        />
        <div className="range-scale">
          <span>素净</span>
          <span>肌理</span>
        </div>
      </section>
      <section className="workshop-section">
        <h3>代码块皮肤</h3>
        <div className="segmented">
          <button
            className={theme.codeSkin === 'obsidian' ? 'active' : ''}
            onClick={() => onChange({ ...theme, codeSkin: 'obsidian' })}
          >
            黑曜石
          </button>
          <button
            className={theme.codeSkin === 'paper' ? 'active' : ''}
            onClick={() => onChange({ ...theme, codeSkin: 'paper' })}
          >
            素笺浅纸
          </button>
        </div>
      </section>
      <div className="workshop-foot">
        <button className="ghost-button" onClick={() => onChange(defaultTheme)}>
          <RotateCcw size={14} />
          <span>恢复默认</span>
        </button>
        <p className="workshop-note">原型阶段主题只保存在当前页面内存，刷新后恢复默认。</p>
      </div>
    </aside>
  );
}
