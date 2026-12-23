import { TextPanel } from './Text'
import { Files, UploadProgress, useFolder } from './Files'
import { tr } from '../i18n'
import transfer from '../../assets/transfer.svg'
import { Copy, Unlink, Upload, Camera, Type } from 'lucide-react'

export function Folder() {
  const { files } = useFolder()
  return (
    <>
      <section id="ready" hidden>
        <div className="row">
          <div className="status online">{tr('已连接')}</div>
          <button className="text danger" id="end" data-icon="unlink">
            <Unlink aria-hidden="true" />
            {tr('断开连接')}
          </button>
        </div>
        <input id="files" type="file" multiple hidden />
        <input id="photo" type="file" accept="image/*" capture="environment" hidden />
        <div className="sendActions">
          <button id="send" className="primary" data-icon="upload">
            <Upload aria-hidden="true" />
            {tr('添加文件')}
          </button>
          <button
            type="button"
            id="takePhoto" data-tooltip=""
            className="primary"
            data-icon="camera"
            aria-label={tr('拍照发送')}
          >
            <Camera aria-hidden="true" />
          </button>
          <button type="button" id="sendText" className="primary" data-tooltip="" aria-label={tr('发送文本')}>
            <Type aria-hidden />
          </button>
        </div>
        <TextPanel />
        <div id="dropHint" hidden>
          <strong>{tr('松开发送文件')}</strong>
        </div>
        <div id="upload">
          <UploadProgress />
        </div>
        <div className="row folder-header">
          <h2>
            {tr('共享文件夹')}
            <span id="fileCount">{files.length}</span>
          </h2>
          <span id="progress" className="meter" hidden></span>
          <button className="text" id="zip" hidden>
            {tr('打包下载电脑文件')}
          </button>
        </div>
        <div id="emptyFolder" hidden={files.length !== 0}>
          <img src={transfer} alt="" />
          <strong>{tr('还没有文件')}</strong>
          <p className="dropHelp">{tr('拖入文件或点击「添加文件」')}</p>
          <p className="folderHelp">{tr('双方添加的文件都会出现在这里')}</p>
        </div>
        <div id="folder" aria-label={tr('共享文件夹')}>
          <Files />
        </div>
        <button id="copyTransferLog" type="button" className="text" data-icon="copy" hidden>
          <Copy aria-hidden="true" />
          {tr('复制连接日志')}
        </button>
        <p className="notice">{tr('传输期间请保持此页面打开。断开后共享文件夹会清空。')}</p>
      </section>
      <div id="logPanel" role="dialog" aria-labelledby="logTitle" hidden>
        <div>
          <strong id="logTitle">{tr('连接日志')}</strong>
          <p>{tr('Portal 不会上传连接日志。')}</p>
          <p>{tr('浏览器未允许自动复制，请长按下方文字全选复制。')}</p>
          <textarea id="logText" readOnly aria-label={tr('连接日志')} spellCheck="false"></textarea>
          <button type="button" id="closeLog">
            {tr('关闭')}
          </button>
        </div>
      </div>
    </>
  )
}
