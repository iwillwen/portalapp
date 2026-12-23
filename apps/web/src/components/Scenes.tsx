import { useState, useRef, useEffect } from 'react'
import { tr } from '../i18n'

export function Diagram({ index }: { index: number }) {
  return (
    <svg className="diagram" viewBox="0 0 360 176" aria-hidden="true" fill="currentColor">
      <defs>
        <g id="handset">
          <rect width="42" height="78" rx="8" />
          <rect x="4" y="5" width="34" height="67" rx="4" fill="white" />
          <path d="M14 5h14" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
          <path d="M15 67h12" stroke="currentColor" strokeWidth="2" />
        </g>
        <g id="terminal">
          <rect width="78" height="53" rx="4" />
          <path fill="white" d="M5 5h68v40H5z" />
          <path d="M33 52h12v11h12v4H21v-4h12z" />
        </g>
        <g id="runner" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <circle cx="16" cy="-42" r="11" fill="currentColor" stroke="none" />
          <path strokeWidth="18" d="M6-21L-9 7" />
          <path strokeWidth="10" d="M5-23L-22-20-37-1M6-21L21-3 42-14" />
          <path strokeWidth="13" d="M-9 7L-30 28-54 19M-8 7L19 21 25 51" />
        </g>
        <g id="scene-photo">
          <rect width="48" height="38" rx="3" fill="white" stroke="currentColor" strokeWidth="3.5" />
          <circle fill="#ff9000" cx="34" cy="11" r="4" />
          <path fill="#008de4" d="M5 32l12-21 12 15 6-6 8 12z" />
        </g>
        <g id="door">
          <ellipse rx="17" ry="61" fill="#fff" stroke="currentColor" strokeWidth="7" />
          <ellipse rx="11" ry="54" fill="currentColor" opacity=".19" />
        </g>
        <g id="person">
          <circle cy="-41" r="11" />
          <path
            d="M-5 7l-10 46M4 7l13 46M0-18l-16 19 4 18M2-19l19 16 13-17"
            fill="none"
            stroke="currentColor"
            strokeWidth="10"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <rect x="-10" y="-26" width="21" height="43" rx="9" />
          <use href="#handset" transform="translate(24 -42) rotate(-12) scale(.32)" />
        </g>
      </defs>
      <path d="M9 151H351" stroke="currentColor" strokeWidth="3" />
      <path d="M10 158h55m236 0h49" stroke="currentColor" strokeWidth="5" strokeDasharray="2 4" />
      <g {...(index === 0 ? {} : { hidden: true })}>
        <use href="#door" color="#0098ff" transform="translate(86 86) rotate(-9)" />
        <use href="#door" color="#ff9000" transform="translate(255 86) rotate(9)" />
        <use href="#handset" x="10" y="71" />
        <use href="#scene-photo" transform="translate(17 98) scale(.58)" />
        <use href="#terminal" x="278" y="82" />
        <use href="#runner" transform="translate(162 92)" />
        <use href="#scene-photo" transform="translate(196 42) rotate(-9) scale(.86)" />
        <path d="M84 63h42m-28 11h17m-34 25h39" stroke="#0098ff" strokeWidth="4" />
        <path
          d="M294 98h39m-7-7 7 7-7 7M333 113h-39m7-7-7 7 7 7"
          stroke="#ff9000"
          strokeWidth="4"
          fill="none"
        />
      </g>
      <g {...(index === 1 ? {} : { hidden: true })}>
        <use href="#terminal" x="5" y="82" />
        <use href="#terminal" x="277" y="82" />
        <use href="#door" color="#0098ff" transform="translate(99 105) scale(.85 .7)" />
        <use href="#door" color="#ff9000" transform="translate(261 105) scale(.85 .7)" />
        <path
          d="M71 63Q180-30 289 63"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeDasharray="5 6"
        />
        <path d="M271 60l20 5-7-20z" />
        <circle cx="159" cy="56" r="11" />
        <path d="M156 81l-7 25" stroke="currentColor" strokeWidth="21" strokeLinecap="round" />
        <path
          d="M149 104l-15 25-17-6m32-19 23 13 6 27"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="12"
        />
        <path
          d="M156 78l25 24 37-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="10"
          strokeLinecap="round"
        />
        <path
          d="M180 67h19l5 6h26v31h-50z"
          fill="#ffac31"
          stroke="currentColor"
          strokeWidth="3.5"
          strokeLinejoin="round"
        />
        <path d="M182 82h46" stroke="white" strokeWidth="3" />
        <path
          d="M151 81l15 23h26"
          fill="none"
          stroke="currentColor"
          strokeWidth="10"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M24 105h40m-11-10 11 10-11 10"
          fill="none"
          stroke="#0098ff"
          strokeWidth="5"
        />
        <path d="M301 105l10 9 18-21" fill="none" stroke="#ff9000" strokeWidth="5" />
      </g>
      <g {...(index === 2 ? {} : { hidden: true })}>
        <use href="#person" transform="translate(48 92)" />
        <use href="#person" transform="translate(312 92) scale(-1 1)" />
        <use href="#door" color="#0098ff" transform="translate(116 86) rotate(8)" />
        <use href="#door" color="#ff9000" transform="translate(244 86) rotate(-8)" />
        <use href="#scene-photo" transform="translate(152 60) rotate(-10) scale(1.1)" />
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M143 37H217M207 27l10 10-10 10"
          stroke="#0098ff"
          strokeWidth="5"
          fill="none"
        />
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M217 120H143M153 110l-10 10 10 10"
          stroke="#ff9000"
          strokeWidth="5"
          fill="none"
        />
      </g>
      <g {...(index === 3 ? {} : { hidden: true })} id="agentScene">
        <use href="#door" color="#0098ff" transform="translate(113 87) rotate(-6)" />
        <use href="#door" color="#ff9000" transform="translate(245 87) rotate(6)" />
        <use href="#person" transform="translate(316 92) scale(-1 1)" />
        <rect x="11" y="50" width="70" height="49" rx="12" />
        <path stroke="currentColor" strokeWidth="5" d="M46 35v17M4 66v17M88 66v17" />
        <circle cx="46" cy="32" r="6" fill="#0098ff" />
        <path d="M31 68v9M61 68v9" stroke="white" strokeWidth="7" strokeLinecap="round" />
        <rect x="20" y="103" width="52" height="38" rx="5" />
        <path d="M31 113l8 8-8 8m13-1h15" fill="none" stroke="white" strokeWidth="4" />
        <path d="M35 140v11m22-11v11M22 109l-12 21m60-19 22-12" stroke="currentColor" strokeWidth="8" />
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M107 84H224M212 72l12 12-12 12"
          stroke="#0098ff"
          strokeWidth="5"
          fill="none"
        />
        <g transform="rotate(-10 173 81)" stroke="currentColor" strokeWidth="4">
          <path d="M147 46h36l18 18v51h-54z" fill="white" />
          <path d="M183 47v17h17M157 78h34m-34 11h34m-34 11h19" fill="none" />
        </g>
        <path d="M192 30l3 9 9 3-9 3-3 9-3-9-9-3 9-3z" fill="#ff9000" />
      </g>
    </svg>
  )
}

const slides = [
  ['免安装、免注册', '一台设备打开 Portal，另一台用任意扫码工具扫一扫，就能双向传文件。'],
  ['两台电脑互传文件', '在另一台电脑打开 Portal，输入右侧的连接 ID。'],
  ['两部手机互传', '一部手机打开 Portal，另一部用相机或任意扫码工具扫描二维码。'],
  ['让 AI Agent 收发文件', '手机扫码连接本机 Agent，既能发送文件，也能接收文件。'],
]
export function Scenes() {
  const [current, select] = useState(0)
  const container = useRef<HTMLDivElement>(null)
  const [manual, setManual] = useState(false)
  useEffect(() => {
    if (manual) return
    const reduced = matchMedia('(prefers-reduced-motion:reduce)')
    const timer = setInterval(() => {
      const el = container.current
      if (!document.hidden && !reduced.matches && el?.offsetWidth && !el.matches(':hover,:focus-within'))
        select((i) => (i + 1) % slides.length)
    }, 6500)
    return () => clearInterval(timer)
  }, [manual])
  return (
    <div className="scenes" ref={container}>
      <Diagram index={current} />
      {slides.map(([title, desc], i) => (
        <article key={title} hidden={current !== i}>
          <h1>{tr(title)}</h1>
          <p>{tr(desc)}</p>
          {i === 3 && <a href="./cli">Portal CLI →</a>}
        </article>
      ))}
      <div className="steps">
        {slides.map(([title], i) => (
          <button
            key={title}
            type="button"
            data-tooltip="" aria-label={tr(title)}
            aria-pressed={i === current}
            onClick={() => {
              setManual(true)
              select(i)
            }}
          />
        ))}
      </div>
    </div>
  )
}
