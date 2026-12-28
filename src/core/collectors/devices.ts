import { networkInterfaces, platform } from 'node:os'
import type { AudioDevice, DevicesSnapshot, NetworkAdapter, ProxySettings } from '../../shared/types'
import { runCommand, runPowerShell } from '../exec'
import { pathExists, readFileSnapshot, readTextFile } from '../fsutil'
import { sha256 } from '../hash'
import { hostsFilePath } from '../paths'

function adaptersFromOs(): NetworkAdapter[] {
  const ifaces = networkInterfaces()
  const adapters: NetworkAdapter[] = []
  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue
    const ipv4 = entries.filter((entry) => String(entry.family) === 'IPv4' || String(entry.family) === '4').map((entry) => entry.address)
    const ipv6 = entries.filter((entry) => String(entry.family) === 'IPv6' || String(entry.family) === '6').map((entry) => entry.address)
    const mac = entries.find((entry) => entry.mac && entry.mac !== '00:00:00:00:00:00')?.mac
    adapters.push({
      id: name,
      name,
      mac,
      ipv4,
      ipv6,
      status: ipv4.length || ipv6.length ? 'up' : 'down'
    })
  }
  return adapters.sort((a, b) => a.name.localeCompare(b.name))
}

async function collectHosts(): Promise<DevicesSnapshot['hosts']> {
  const path = hostsFilePath()
  const snapshot = await readFileSnapshot(path)
  if (!snapshot.exists) {
    return { path, hash: '', contents: '', readable: false, error: 'hosts file not found' }
  }
  if (snapshot.error) {
    return { path, hash: '', contents: '', readable: false, error: snapshot.error }
  }
  const contents = snapshot.contents ?? ''
  return {
    path,
    hash: snapshot.hash ?? sha256(contents),
    contents,
    readable: true
  }
}

async function collectWindowsAudio(): Promise<AudioDevice[]> {
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms | Out-Null
$devices = @()
Get-PnpDevice -Class AudioEndpoint -Status OK -ErrorAction SilentlyContinue | ForEach-Object {
  $kind = if ($_.FriendlyName -match 'Microphone|Mic|Input|Headset Microphone') { 'input' } else { 'output' }
  $devices += [pscustomobject]@{
    id = $_.InstanceId
    name = $_.FriendlyName
    kind = $kind
    isDefault = $false
  }
}
$devices | ConvertTo-Json -Compress
`
  const result = await runPowerShell(script)
  try {
    const parsed = JSON.parse(result.stdout || '[]') as AudioDevice[] | AudioDevice
    const list = Array.isArray(parsed) ? parsed : parsed ? [parsed] : []
    if (list[0]) list[0].isDefault = list[0].kind === 'output'
    const firstInput = list.find((device) => device.kind === 'input')
    if (firstInput) firstInput.isDefault = true
    return list
  } catch {
    return []
  }
}

async function collectMacAudio(): Promise<AudioDevice[]> {
  const result = await runCommand('system_profiler', ['SPAudioDataType', '-json'], { timeoutMs: 15000 })
  const devices: AudioDevice[] = []
  if (result.code !== 0) return devices
  try {
    const parsed = JSON.parse(result.stdout) as {
      SPAudioDataType?: Array<{
        _name?: string
        _items?: Array<Record<string, string>>
        coreaudio_default_audio_input_device?: string
        coreaudio_default_audio_output_device?: string
        coreaudio_input_source?: string
        coreaudio_output_source?: string
      }>
    }
    for (const group of parsed.SPAudioDataType ?? []) {
      for (const item of group._items ?? []) {
        const name = item._name || 'Audio device'
        const input = item.coreaudio_input_source || item.coreaudio_device_input
        const output = item.coreaudio_output_source || item.coreaudio_device_output
        if (input || item.coreaudio_default_audio_input_device === 'spaudio_yes') {
          devices.push({
            id: `${name}:input`,
            name,
            kind: 'input',
            isDefault: item.coreaudio_default_audio_input_device === 'spaudio_yes'
          })
        }
        if (output || item.coreaudio_default_audio_output_device === 'spaudio_yes' || !input) {
          devices.push({
            id: `${name}:output`,
            name,
            kind: 'output',
            isDefault: item.coreaudio_default_audio_output_device === 'spaudio_yes'
          })
        }
      }
    }
  } catch {
    return devices
  }
  return devices
}

async function collectLinuxAudio(): Promise<AudioDevice[]> {
  const devices: AudioDevice[] = []
  const sinks = await runCommand('pactl', ['list', 'short', 'sinks'])
  const sources = await runCommand('pactl', ['list', 'short', 'sources'])
  const defaultSink = (await runCommand('pactl', ['get-default-sink'])).stdout.trim()
  const defaultSource = (await runCommand('pactl', ['get-default-source'])).stdout.trim()

  if (sinks.code === 0) {
    for (const line of sinks.stdout.split('\n')) {
      const parts = line.split('\t')
      if (parts.length < 2) continue
      devices.push({
        id: parts[1],
        name: parts[1],
        kind: 'output',
        isDefault: parts[1] === defaultSink
      })
    }
  }
  if (sources.code === 0) {
    for (const line of sources.stdout.split('\n')) {
      const parts = line.split('\t')
      if (parts.length < 2) continue
      if (parts[1].endsWith('.monitor')) continue
      devices.push({
        id: parts[1],
        name: parts[1],
        kind: 'input',
        isDefault: parts[1] === defaultSource
      })
    }
  }

  if (devices.length === 0 && (await pathExists('/proc/asound/cards'))) {
    const cards = await readTextFile('/proc/asound/cards')
    for (const line of cards.split('\n')) {
      const match = line.match(/^\s*(\d+)\s+\[(.+?)\]:\s+(.*)$/)
      if (!match) continue
      devices.push({
        id: `alsa-${match[1]}`,
        name: `${match[2].trim()} ${match[3]}`.trim(),
        kind: 'output',
        isDefault: match[1] === '0'
      })
    }
  }
  return devices
}

async function collectDns(): Promise<string[]> {
  if (platform() === 'win32') {
    const result = await runPowerShell(
      `(Get-DnsClientServerAddress -AddressFamily IPv4 | Select-Object -ExpandProperty ServerAddresses) -join ','`
    )
    return unique(result.stdout.split(/[,\s]+/).map((value) => value.trim()).filter(Boolean))
  }
  if (platform() === 'darwin') {
    const result = await runCommand('scutil', ['--dns'])
    const servers = [...result.stdout.matchAll(/nameserver\[\d+\]\s*:\s*(\S+)/g)].map((match) => match[1])
    return unique(servers)
  }
  if (await pathExists('/etc/resolv.conf')) {
    const text = await readTextFile('/etc/resolv.conf')
    return unique(
      text
        .split('\n')
        .map((line) => line.match(/^nameserver\s+(\S+)/)?.[1])
        .filter((value): value is string => Boolean(value))
    )
  }
  return []
}

async function collectProxy(): Promise<ProxySettings> {
  if (platform() === 'win32') {
    const result = await runPowerShell(`
$reg = Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'
@{
  enabled = [bool]$reg.ProxyEnable
  server = [string]$reg.ProxyServer
  pac = [string]$reg.AutoConfigURL
  bypass = [string]$reg.ProxyOverride
} | ConvertTo-Json -Compress
`)
    try {
      const parsed = JSON.parse(result.stdout || '{}') as {
        enabled?: boolean
        server?: string
        pac?: string
        bypass?: string
      }
      return {
        enabled: Boolean(parsed.enabled),
        http: parsed.server,
        https: parsed.server,
        pacUrl: parsed.pac || undefined,
        bypass: parsed.bypass || undefined,
        source: 'windows-internet-settings'
      }
    } catch {
      return { enabled: false, source: 'windows-internet-settings' }
    }
  }

  if (platform() === 'darwin') {
    const result = await runCommand('scutil', ['--proxy'])
    const enabled = /HTTPEnable\s*:\s*1/.test(result.stdout) || /SOCKSEnable\s*:\s*1/.test(result.stdout)
    const httpHost = result.stdout.match(/HTTPProxy\s*:\s*(\S+)/)?.[1]
    const httpPort = result.stdout.match(/HTTPPort\s*:\s*(\S+)/)?.[1]
    const httpsHost = result.stdout.match(/HTTPSProxy\s*:\s*(\S+)/)?.[1]
    const httpsPort = result.stdout.match(/HTTPSPort\s*:\s*(\S+)/)?.[1]
    const socksHost = result.stdout.match(/SOCKSProxy\s*:\s*(\S+)/)?.[1]
    const socksPort = result.stdout.match(/SOCKSPort\s*:\s*(\S+)/)?.[1]
    const pacUrl = result.stdout.match(/ProxyAutoConfigURLString\s*:\s*(\S+)/)?.[1]
    return {
      enabled,
      http: httpHost ? `${httpHost}:${httpPort ?? ''}` : undefined,
      https: httpsHost ? `${httpsHost}:${httpsPort ?? ''}` : undefined,
      socks: socksHost ? `${socksHost}:${socksPort ?? ''}` : undefined,
      pacUrl,
      source: 'scutil'
    }
  }

  const http = process.env.http_proxy || process.env.HTTP_PROXY
  const https = process.env.https_proxy || process.env.HTTPS_PROXY
  const socks = process.env.all_proxy || process.env.ALL_PROXY
  const noProxy = process.env.no_proxy || process.env.NO_PROXY
  return {
    enabled: Boolean(http || https || socks),
    http,
    https,
    socks,
    bypass: noProxy,
    source: 'environment'
  }
}

function unique(values: string[]): string[] {
  return [...new Set(values)]
}

export async function collectDevices(): Promise<DevicesSnapshot> {
  const audio =
    platform() === 'win32'
      ? await collectWindowsAudio()
      : platform() === 'darwin'
        ? await collectMacAudio()
        : await collectLinuxAudio()

  return {
    audio,
    adapters: adaptersFromOs(),
    dnsServers: await collectDns(),
    proxy: await collectProxy(),
    hosts: await collectHosts()
  }
}
