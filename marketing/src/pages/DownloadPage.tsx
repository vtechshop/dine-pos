import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Download, Monitor, Apple, Terminal, Printer, RefreshCw, ShieldCheck } from 'lucide-react';
import { usePageSEO } from '../hooks/usePageSEO';

// Installers are published as GitHub release files with fixed names, so these
// links always point to the newest version (see .github/workflows/desktop-release.yml).
const RELEASES = 'https://github.com/vtechshop/dine-pos/releases/latest/download';

type OS = 'windows' | 'mac' | 'linux';

const PLATFORMS: {
  os: OS; name: string; icon: typeof Monitor; file: string; needs: string; steps: string[];
}[] = [
  {
    os: 'windows', name: 'Windows', icon: Monitor, file: 'DinePOS-Setup.exe', needs: 'Windows 10 or 11 (64-bit)',
    steps: [
      'Open the downloaded DinePOS-Setup.exe.',
      'If Windows says “Windows protected your PC”, click More info → Run anyway.',
      'Follow the installer, then open DinePOS from the desktop icon and log in.',
    ],
  },
  {
    os: 'mac', name: 'Mac', icon: Apple, file: 'DinePOS-Mac.dmg', needs: 'macOS 11 or later · Apple Silicon and Intel',
    steps: [
      'Open the downloaded DinePOS-Mac.dmg and drag DinePOS into Applications.',
      'Open DinePOS. If the Mac says it can’t be checked, go to System Settings → Privacy & Security and click Open Anyway.',
      'Log in with your Dine POS account.',
    ],
  },
  {
    os: 'linux', name: 'Linux', icon: Terminal, file: 'DinePOS-Linux.AppImage', needs: 'Ubuntu, Debian, Fedora and most others (64-bit)',
    steps: [
      'Right-click the downloaded DinePOS-Linux.AppImage → Properties → allow running as a program.',
      'Double-click it to open DinePOS.',
      'Log in with your Dine POS account.',
    ],
  },
];

function detectOS(): OS {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent.toLowerCase();
  if (ua.includes('mac')) return 'mac';
  if (ua.includes('linux') && !ua.includes('android')) return 'linux';
  return 'windows';
}

export function DownloadPage() {
  usePageSEO(
    'Download Dine POS for Windows, Mac and Linux',
    'Install the Dine POS desktop app on Windows, Mac or Linux. Bills print straight to your receipt printer — no print window.',
  );
  const mine = useMemo(detectOS, []);

  return (
    <div>
      {/* Hero */}
      <section className="bg-[#1C0800] px-5 py-20 text-center text-white">
        <h1 className="mb-3 text-4xl font-extrabold">Download Dine POS</h1>
        <p className="mx-auto max-w-xl text-gray-400">
          The desktop app for your billing counter. Bills print straight to your receipt printer — no print window.
        </p>
      </section>

      {/* Downloads */}
      <section className="mx-auto max-w-5xl px-5 py-16">
        <div className="grid gap-5 md:grid-cols-3">
          {PLATFORMS.map(({ os, name, icon: Icon, file, needs }) => {
            const recommended = os === mine;
            return (
              <div
                key={os}
                className={`flex flex-col items-center rounded-2xl border bg-white p-6 text-center shadow-sm ${
                  recommended ? 'border-[#E8380D] ring-2 ring-[#E8380D]/15' : 'border-gray-200'
                }`}
              >
                <span className="mb-3 flex h-14 w-14 items-center justify-center rounded-xl bg-[#FFF6EE] text-[#E8380D]">
                  <Icon size={28} />
                </span>
                <h2 className="text-lg font-bold text-gray-900">{name}</h2>
                <p className="mb-5 mt-1 min-h-[2.5rem] text-sm text-gray-500">{needs}</p>
                <a
                  href={`${RELEASES}/${file}`}
                  className={`mt-auto inline-flex w-full items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold ${
                    recommended
                      ? 'bg-[#E8380D] text-white hover:bg-[#C93008]'
                      : 'border border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                  }`}
                >
                  <Download size={16} /> Download for {name}
                </a>
                <p className={`mt-2 text-xs font-medium text-[#E8380D] ${recommended ? '' : 'invisible'}`} aria-hidden={!recommended}>
                  Recommended for this computer
                </p>
              </div>
            );
          })}
        </div>

        <p className="mt-6 text-center text-sm text-gray-500">
          Prefer the browser? <a href="https://web.dinepos.happya.in" className="text-[#E8380D] hover:underline">Open Dine POS on the web</a> — no install needed.
        </p>
      </section>

      {/* Why */}
      <section className="border-t border-gray-100 bg-[#FFF6EE] px-5 py-14">
        <div className="mx-auto grid max-w-5xl gap-8 md:grid-cols-3">
          {[
            { icon: Printer, title: 'Prints straight away', text: 'Pick your receipt printer once. Pay & Print and KOT & Print go straight to it — no print window every time.' },
            { icon: RefreshCw, title: 'Always up to date', text: 'It opens your Dine POS account, so new features appear automatically. Same login, same data as the web.' },
            { icon: ShieldCheck, title: 'Just Dine POS', text: 'A clean window for your counter. Other websites open in your normal browser.' },
          ].map(({ icon: Icon, title, text }) => (
            <div key={title}>
              <Icon size={22} className="mb-2 text-[#E8380D]" />
              <h3 className="mb-1 font-bold text-gray-900">{title}</h3>
              <p className="text-sm text-gray-600">{text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* How to install */}
      <section className="mx-auto max-w-5xl px-5 py-16">
        <h2 className="mb-8 text-center text-2xl font-bold text-gray-900">How to install</h2>
        <div className="grid gap-8 md:grid-cols-3">
          {PLATFORMS.map(({ os, name, steps }) => (
            <div key={os}>
              <h3 className="mb-3 font-bold text-gray-900">{name}</h3>
              <ol className="list-decimal space-y-2 pl-5 text-sm text-gray-600">
                {steps.map(s => <li key={s}>{s}</li>)}
              </ol>
            </div>
          ))}
        </div>
        <div className="mx-auto mt-10 max-w-2xl rounded-xl border border-gray-200 bg-white p-5 text-sm text-gray-600">
          <p className="mb-1 font-semibold text-gray-900">First time? Choose your receipt printer</p>
          In the app’s top menu, open <strong>Receipt printer</strong>, pick your printer, then click <strong>Print a test bill</strong>.
        </div>
        <p className="mt-8 text-center text-sm text-gray-500">
          Need help? <Link to="/contact" className="text-[#E8380D] hover:underline">Contact us</Link>.
        </p>
      </section>
    </div>
  );
}
