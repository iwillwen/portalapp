"""Exercise the arm64 simulator and macOS libraries with synthetic files only."""
from pathlib import Path
from subprocess import Popen, PIPE
import json, sys, tempfile, time, os, select

def call(process, op="view", **fields):
    process.stdin.write(json.dumps(dict(op=op, **fields))+"\n")
    process.stdin.flush()
    assert select.select([process.stdout], [], [], 10)[0], "native call timeout"
    result = json.loads(process.stdout.readline())
    assert not result.get("error") and not result.get("notice"), "native call failed"
    return result

def wait(process, check):
    for _ in range(240):
        state = call(process)
        if check(state):
            return state
        time.sleep(.1)
    raise RuntimeError("native timeout in phase " + str(state.get("phase")))

with tempfile.TemporaryDirectory() as root:
    root = Path(root)
    mac = Popen(["build/probe-macosx"], stdin=PIPE, stdout=PIPE, text=True)
    sim = Popen(["xcrun","simctl","spawn",sys.argv[1],str(Path("build/probe-iphonesimulator").resolve())],
                stdin=PIPE, stdout=PIPE, text=True)
    try:
        name = call(mac,"start",root=str(root/"mac"))["name"]
        phone = call(sim,"start",root=str(root/"sim"))["name"]
        for process in (mac, sim):
            wait(process, lambda s: bool(s.get("invite")))
            call(process, "discover", enabled=True)
        peers = wait(sim,lambda s:any(p["name"]==name for p in s["peers"]))["peers"]
        call(sim,"connect",peer=next(p["id"] for p in peers if p["name"]==name))
        a,b = [wait(p,lambda s:len(s.get("code",""))==4) for p in (mac,sim)]
        assert a["code"]==b["code"] and a["peer"]==phone and b["peer"]==name
        call(mac,"approve",id=a["id"])
        wait(sim,lambda s:s["phase"]=="ready")
        for sender, target in [(sim,mac),(mac,sim)]:
            src = root/("手机.bin" if sender is sim else "Mac.bin")
            src.write_bytes(os.urandom(8388609))
            extra = root/(src.stem+"-notes.txt")
            extra.write_text("Portal synthetic fixture", encoding="utf-8")
            batch = [src, extra]
            call(sender, "share", id=call(sender)["id"], paths=[str(p) for p in batch])
            def remote(state):
                return {item["name"]: item for item in state["files"] if item["source"] == "remote"}
            state = wait(target, lambda s: all(p.name in remote(s) for p in batch))
            call(target, "downloadAll", id=state["id"], files=[remote(state)[p.name]["id"] for p in batch])
            final = wait(target, lambda s: all(remote(s).get(p.name, {}).get("saved") for p in batch))
            for path in batch:
                saved = Path(remote(final)[path.name]["saved"])
                assert saved.read_bytes() == path.read_bytes()
                print("PASS", path.name, path.stat().st_size)
        call(sim,"end",id=b["id"])
        wait(mac,lambda s:s["phase"]=="idle")
    finally:
        for p in (sim,mac):
            p.stdin.close()
            p.wait(timeout=5)
