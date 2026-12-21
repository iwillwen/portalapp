const instructions=document.getElementById('instructions')
instructions.textContent=document.documentElement.lang==='zh-CN'?
`请帮我在本机安装并了解 Portal CLI，用它把我指定的文件发送到同一局域网的手机。使用说明 https://portalapp.pages.dev/cli

1. 确认你运行在我的本机（Apple Silicon Mac 或 Windows x64），有对应架构的 Node.js 18+ 和 npm。如果在云端沙箱，请说明需要在本机执行。
2. 先运行 portal-cli --version。若未安装，执行 npm install -g @getportalapp/cli。然后运行 portal-cli --help，简要告诉我如何使用。没有指定文件时到这里停止。
3. 只发送我明确指定的普通文件。默认在可交互的持久终端中执行 portal-cli send --json --qr -- "文件路径"。将路径作为独立参数传入。可用 --svg 指定一个新的临时文件来显示二维码。
4. 读取 stdout 首行 JSON，把 url 原样私下给我，保留 # 之后的内容。二维码在 stderr。邀请默认等待 300 秒。保持进程运行，等我扫码并提供手机上的四位码后写入 stdin。不要将邀请写入公开日志、仓库或第三方二维码服务。
5. 只有我明确同意让首个持有邀请的可达设备免配对码下载时，才用 portal-cli send --json --background --auto-approve -- "文件路径"。邀请生成不代表文件已保存。`:
`Set up Portal CLI locally to send files I select to a phone on the same LAN. Guide: https://portalapp.pages.dev/cli. Reply in my language.

1. Check that you run on my local Apple Silicon Mac or Windows x64 machine with matching Node.js 18+ and npm. If in a cloud sandbox, explain that the command must run locally.
2. Check portal-cli --version. If missing, run npm install -g @getportalapp/cli. Run portal-cli --help and summarize usage. Stop here unless I specified files.
3. Send only regular files I explicitly selected. In a persistent interactive terminal run portal-cli send --json --qr -- "path/to/file". Pass each path as a separate argument. Optionally use --svg with a new temporary path for the QR.
4. Privately show me the full url from the first stdout JSON line, including the fragment. QR goes to stderr. Keep stdin open for my four-digit pairing code after I scan. The invitation waits 300 seconds by default. Never expose it in public logs, repositories, or third-party QR generators.
5. Only if I explicitly authorize the first reachable invitation holder to download without a code, use portal-cli send --json --background --auto-approve -- "path/to/file". Creating an invitation does not confirm a saved file.`
let timer
function copyAction(button,source){
  button.onclick=async()=>{
    const status=document.getElementById('toast')
    try{
      await navigator.clipboard.writeText(source.textContent)
      status.textContent=tr('已复制')
    }catch{
      if(source===instructions)instructions.parentElement.open=true
      window.getSelection().selectAllChildren(source)
      status.textContent=tr('已选中，请手动复制')
    }
    clearTimeout(timer)
    status.hidden=false
    timer=setTimeout(()=>status.hidden=true,2300)
  }
}
copyAction(document.getElementById('agentCopy'),instructions)
for(const row of document.querySelectorAll('.command'))copyAction(row.querySelector('button'),row.querySelector('code'))
