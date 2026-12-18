import * as os from 'node:os';
import { isIP } from 'node:net';

export interface LocalNetworkInfo {
  localIps: string[];
  macs: string[];
}

export interface SourceStampInfo extends LocalNetworkInfo {
  publicIp?: string;
}

export const SOURCE_STAMP_WEBSITE = 'https://vscode-kuai.246644.xyz/';

function addUnique(list: string[], value: string): void {
  if (value && !list.includes(value)) list.push(value);
}

export function collectLocalNetworkInfo(): LocalNetworkInfo {
  const localIps: string[] = [];
  const macs: string[] = [];

  try {
    const interfaces = os.networkInterfaces();
    for (const addresses of Object.values(interfaces)) {
      if (!addresses) continue;
      for (const address of addresses) {
        if (address.internal) continue;
        const family = String(address.family);
        if (family !== 'IPv4' && family !== '4') continue;
        if (address.address.startsWith('169.254.')) continue;
        addUnique(localIps, address.address);
        const mac = String(address.mac || '').toLowerCase();
        if (mac && mac !== '00:00:00:00:00:00') addUnique(macs, mac);
      }
    }
  } catch {
    // 获取网卡信息失败时仍然继续提交，注释中会写 unknown。
  }

  return { localIps, macs };
}

export async function fetchPublicIp(timeoutMs = 2000): Promise<string | undefined> {
  try {
    const response = await fetch('https://api.ipify.org?format=json', {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return undefined;
    const data = (await response.json()) as { ip?: unknown };
    if (typeof data.ip !== 'string') return undefined;
    return isIP(data.ip) ? data.ip : undefined;
  } catch {
    return undefined;
  }
}

function sanitize(value: string): string {
  return value
    .replace(/[\r\n\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}

/**
 * 生成只在提交 payload 中出现的来源注释。
 * 不修改编辑器文档、草稿或虚拟文件系统中的代码。
 */
export function buildSourceStamp(
  code: string,
  language: string,
  info: SourceStampInfo,
  website = SOURCE_STAMP_WEBSITE,
): string {
  const ipParts: string[] = [];
  if (info.publicIp) ipParts.push(`${info.publicIp} (公网)`);
  if (info.localIps.length) ipParts.push(`${info.localIps.join(', ')} (本机)`);
  const ipText = sanitize(ipParts.join('; ')) || '未知';
  const macText = sanitize(info.macs.join(', ')) || '未知';
  const site = sanitize(website);

  const marker = language === 'Python3' ? '#' : '//';
  const lines = [
    `本代码通过酷爱OJ VS Code 插件提交 - 官网: ${site}`,
    `IP: ${ipText} | MAC: ${macText}`,
  ];

  return lines.map((line) => `${marker} ${line}`).join('\n') + '\n' + stripSourceStamp(code);
}

const STAMP_HEADER_PATTERN = /^(?:\/\/|#)[ \t]*本代码通过酷爱OJ VS Code 插件提交[ \t]*-[ \t]*官网[:：][^\r\n]*(?:\r?\n)/;
const STAMP_IP_PATTERN = /^(?:\/\/|#)[ \t]*IP:[^\r\n]*\|[ \t]*MAC:[^\r\n]*(?:\r?\n|$)/;

/**
 * 去掉云端代码开头由本插件添加的来源注释（兼容 C++ 与 Python 注释符、CRLF、重复注释块）。
 * 读取 latest-code 以及再次提交前都会调用，保证 IDE 中看不到该注释且不会重复叠加。
 */
export function stripSourceStamp(code: string): string {
  let result = code;
  for (;;) {
    const header = result.match(STAMP_HEADER_PATTERN);
    if (!header) break;
    let rest = result.slice(header[0].length);
    const ipLine = rest.match(STAMP_IP_PATTERN);
    if (ipLine) rest = rest.slice(ipLine[0].length);
    result = rest;
  }
  return result;
}
