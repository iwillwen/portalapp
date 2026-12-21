"""Build a Retina Finder background and lay out the signed app."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
import subprocess, dmgbuild, json, os
root=Path("build/release")
root.mkdir(exist_ok=True,parents=True)
app=Path("dist/Portal.app")
catalog=json.loads(Path("apps/web/src/i18n/locales.json").read_text())
key="发现附近的 Portal 电脑并与手机互传文件。"
if not os.getenv("PORTAL_SIGNED_APP"):
    for lang,msg in zip(["zh-Hans","en","zh-Hant","ja","ko","de","fr","ru"],[key,*catalog[key]]):
        folder=app/"Contents/Resources"/(lang+".lproj")
        folder.mkdir(exist_ok=True)
        (folder/"InfoPlist.strings").write_text('"NSLocalNetworkUsageDescription" = '+json.dumps(msg,ensure_ascii=False)+';\n')
im=Image.new("RGB",(1320,800),"#f6f9fc")
d=ImageDraw.Draw(im)
blue,orange,ink="#0295ff","#ff9900","#10202d"
for x in range(32,1320,32):
    for y in range(32,800,32):
        d.ellipse((x,y,x+2,y+2),fill="#d5e1ed")
for x,y,color in [(320,402,blue),(1000,402,orange)]:
    d.ellipse((x-190,y-190,x+190,y+190),fill="#ffffff",outline=color,width=6)
    d.ellipse((x-205,y-205,x+205,y+205),outline=color,width=1)
d.line([(574,402),(746,402)],fill=ink,width=7)
d.line([(710,366),(746,402),(710,438)],fill=ink,width=7,joint="curve")
def title(y,t,sz):
    d.text((660,y),t,font=ImageFont.truetype("/System/Library/Fonts/SFNS.ttf",sz),fill=ink,anchor="mm")
title(98,"P O R T A L",54)
title(712,"Drag Portal to Applications",34)
im.save(root/"background@2x.png")
im.resize((660,400),Image.Resampling.LANCZOS).save(root/"background.png")
bg=root/"background.tiff"
subprocess.run(["tiffutil","-cathidpicheck",root/"background.png",root/"background@2x.png","-out",bg],check=True)
identity="Developer ID Application: Chaoyang Gan (4255C7V9NQ)"
def sign(path):
    subprocess.run(["codesign","--force","--timestamp","--options","runtime","--sign",identity,path],check=True)
    subprocess.run(["codesign","--verify","--strict","--verbose=2",path],check=True)
if not os.getenv("PORTAL_SIGNED_APP"):
    sign(app)
subprocess.run(["codesign","--verify","--strict","-R","=anchor apple generic and certificate leaf[subject.CN] = \""+identity+"\"",app],check=True)
subprocess.run(["ditto","-c","-k","--keepParent",app,"dist/Portal-0.6.10-mac-arm64.zip"],check=True)
out="dist/Portal-0.6.10-mac-arm64.dmg"
dmgbuild.build_dmg(out,"Portal",settings={
 "files":[str(app)],"symlinks":{"Applications":"/Applications"},
 "icon_locations":{"Portal.app":(160,188),"Applications":(500,188)},
 "window_rect":((140,130),(660,400)),"background":str(bg),
 "icon_size":112,"text_size":14,"format":"UDZO","badge_icon":"apps/desktop/assets/Portal.icns"})
sign(out)
