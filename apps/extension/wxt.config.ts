import {defineConfig} from 'wxt'
export default defineConfig({
  vite:()=>({define:{__PORTAL_CLI__:'true',__BASE__:JSON.stringify(process.env.PORTAL_EXTENSION_BASE || 'https://portalapp.link/')}}),
  manifest:{
    key:'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA5bw1Z6QI+962esEeOl8ofhNISxw7Y3xuFwsa3rHaxDDnKhss62UzhLkTVnCSKwAzmIApGDNPs//ZZJc/5MaEnek+xAueMy40LhdSLDQ5UrLmcmICdCLuuzHeZFtYSNByNeVqmbFvvvQk9sztBzqUyN4SXdBeU6fPDAiVmUH0g9k0axrGnz8CE6vx453KgWh3BdCmbg1f+w+lYNizRLCNg7CzdvH5X2n+hnH4OG7oNRR26IlhYpG8gf39ETtzX2oT72xZt0Zu5YnrtyO43PgaOdgusJTUwq63znFNDj7fyvMEseF8NHo4LzN5qrXFXRctFP3Re9hNLxMqL/5npIjDDwIDAQAB',
    minimum_chrome_version:'116',
    name:'Portal',icons:{128:'icon.png'},action:{default_title:'Portal'},
    permissions:['contextMenus','storage','offscreen','downloads'],
    host_permissions:[new URL(process.env.PORTAL_EXTENSION_BASE || 'https://portalapp.link/').origin+'/*']
  }
})
