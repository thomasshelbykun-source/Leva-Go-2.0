import { Icon } from './brand';
import { useConfig } from './config';
import { IN_APP } from './inapp';

export function AppDownload({ className = 'app-dl' }: { className?: string }) {
  const build = useConfig()?.app?.android_release_build;
  if (IN_APP || !build || !Number.isSafeInteger(build) || build < 1) return null;
  const url = `https://github.com/thomasshelbykun-source/Leva-Go-2.0/releases/download/apk-${build}/LevaGo-2.0.${build}.apk`;
  return (
    <a className={className} href={url} rel="noopener">
      <Icon name="download" size={20} /> Baixar a app Android
    </a>
  );
}
