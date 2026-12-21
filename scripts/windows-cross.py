"""Cross-build on macOS only. A native Windows build uses upstream fxc unchanged."""
from pathlib import Path
import shutil
import subprocess
import os

base = Path(__file__).resolve().parents[1]
os.chdir(base)
out = base / 'build' / 'Portal-windows-cross'
out.mkdir(parents=True, exist_ok=True)
subprocess.run(['cargo','fetch','--target','x86_64-pc-windows-msvc'],check=True)
source = next((Path(os.getenv('CARGO_HOME', Path.home()/'.cargo'))/'registry/src').glob('*/gpui_renderer_d3d11-0.3.0'))
renderer = out/'renderer'
shutil.copytree(source,renderer,dirs_exist_ok=True)
manifest = renderer/'Cargo.toml'
manifest.write_text(manifest.read_text().replace('"Win32_Graphics_Direct3D",', '"Win32_Graphics_Direct3D", "Win32_Graphics_Direct3D_Fxc",'))
(renderer/'build.rs').write_text('fn main() {}')
rs = renderer/'src/directx_renderer.rs'
data = rs.read_text()
start = data.index('    macro_rules! compiled_shader')
end = data.index('    pub(crate) fn shader_bytes',start)
# Compile the same bundled HLSL on the destination machine, caching each of the 16 programs.
rs.write_text(data[:start]+'''
    fn compile(name: &str) -> Result<Vec<u8>> {
        use windows::{core::PCSTR, Win32::Graphics::Direct3D::Fxc::D3DCompile};
        let src = include_bytes!("shaders.hlsl");
        let (module, stage) = name.rsplit_once('_').unwrap();
        let function = if stage == "vs" { "vertex" } else { "fragment" };
        let entry = std::ffi::CString::new(format!("{module}_{function}"))?;
        let target = std::ffi::CString::new(format!("{stage}_4_1"))?;
        let mut output = None;
        // Both input strings outlive the call. Copy the compiler-owned buffer before dropping the blob.
        unsafe {
            D3DCompile(src.as_ptr().cast(), src.len(), PCSTR::null(), None, None,
                       PCSTR(entry.as_ptr().cast()), PCSTR(target.as_ptr().cast()), 0, 0,
                       &mut output, None)?;
            let blob = output.ok_or_else(||anyhow::anyhow!("missing shader"))?;
            Ok(std::slice::from_raw_parts(blob.GetBufferPointer().cast::<u8>(), blob.GetBufferSize()).to_vec())
        }
    }
    macro_rules! compiled_shader {
        ($name:literal) => {{
            static PROGRAM: std::sync::OnceLock<Vec<u8>> = std::sync::OnceLock::new();
            if PROGRAM.get().is_none() { let _ = PROGRAM.set(compile($name)?); }
            PROGRAM.get().unwrap().as_slice()
        }};
    }
''' + data[end:])
# Build the same embedded Vite frontend as the native build, without stale chunks.
for name in ('apps', 'services', 'packages', 'LICENSE', 'node_modules', 'vite.config.mts', 'package.json', 'package-lock.json', 'tsconfig.json'):
    target = out / name
    if target.is_symlink():
        target.unlink()
    elif target.exists():
        raise RuntimeError(f'Unexpected existing build input: {target}')
    target.symlink_to(base / name)
shutil.copy('Cargo.lock',out)

(out/'Cargo.toml').write_text(Path('Cargo.toml').read_text()+'\n[patch.crates-io]\ngpui_renderer_d3d11 = { path = "renderer" }\n')
target = ['--bin','portal-cli','--no-default-features','--features','cli'] if os.getenv('PORTAL_BUILD_CLI') == '1' else ['--bin','Portal']
subprocess.run(['cargo','xwin','build','--release','--target','x86_64-pc-windows-msvc','--manifest-path',str(out/'Cargo.toml'),'--target-dir',str(base/'target'),*target,'-j','6'],check=True)
