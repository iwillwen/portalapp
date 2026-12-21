import { tr } from '../i18n'

export function IceAddress() {
  return (
    <>
      <p id="icePermission" role="status" hidden />
      <form id="iceAddress" hidden>
        <label htmlFor="peerIP">{tr('连接较慢？可输入对方的 Wi-Fi IPv4 地址直连。')}</label>
        <div>
          <input id="peerIP" dir="ltr" inputMode="decimal" placeholder="192.168.1.10"
            autoComplete="off" spellCheck={false} maxLength={15} required />
          <button type="submit" className="primary">{tr('连接')}</button>
        </div>
      </form>
    </>
  )
}
