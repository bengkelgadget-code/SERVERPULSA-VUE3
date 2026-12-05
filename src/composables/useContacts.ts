import { Capacitor, registerPlugin } from '@capacitor/core'
import { Contacts } from '@capacitor-community/contacts'
import { Toast } from '@capacitor/toast'
import { normalizePhone } from '@/utils/phone'

export { normalizePhone }

interface AppSettingsPlugin {
  openAppSettings(): Promise<void>
}

const AppSettings = registerPlugin<AppSettingsPlugin>('AppSettings')

function extractErrorDetails(err: unknown): { code: string; message: string } {
  if (err && typeof err === 'object') {
    const record = err as { code?: unknown; message?: unknown }
    return {
      code: String(record.code || ''),
      message: String(record.message || err)
    }
  }
  return { code: '', message: String(err || 'Terjadi kesalahan tidak diketahui') }
}

function isUnimplementedError(code: string, message: string): boolean {
  return (
    code.toUpperCase() === 'UNIMPLEMENTED' ||
    /not implemented/i.test(message) ||
    /plugin.*not available/i.test(message)
  )
}

function isMissingManifestError(message: string): boolean {
  return /Missing the following permissions in AndroidManifest\.xml/i.test(message)
}

async function showToast(text: string): Promise<void> {
  try {
    if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Toast')) {
      await Toast.show({ text, duration: 'long' })
    }
  } catch (toastErr) {
    console.warn('[useContacts] Toast error:', toastErr)
  }
}

async function reportError(message: string): Promise<void> {
  await showToast(message)
  window.alert(message)
}

async function openNativeAppSettings(): Promise<boolean> {
  if (Capacitor.getPlatform() !== 'android') return false
  if (!Capacitor.isPluginAvailable('AppSettings')) return false
  try {
    await AppSettings.openAppSettings()
    return true
  } catch (err) {
    console.error('[useContacts] Failed to open app settings:', err)
    return false
  }
}

export function useContacts() {
  async function handlePermanentDenial(): Promise<void> {
    if (Capacitor.isPluginAvailable('AppSettings')) {
      const shouldOpen = window.confirm(
        'Izin kontak ditolak permanen dan sistem tidak lagi menampilkan dialog izin.\n\n' +
          'Buka Pengaturan Aplikasi sekarang untuk mengaktifkan izin Kontak?'
      )
      if (shouldOpen) {
        const opened = await openNativeAppSettings()
        if (opened) {
          await showToast('Pilih Izin (Permissions) > Kontak > Izinkan.')
          return
        }
      } else {
        await showToast('Izin kontak ditolak. Aktifkan di Pengaturan > Aplikasi > Konter Pulsa > Izin > Kontak.')
        return
      }
    }

    await reportError(
      'Izin kontak ditolak permanen. Silakan buka Pengaturan HP > Aplikasi > Konter Pulsa > Izin > Kontak, lalu pilih Izinkan.'
    )
  }

  async function ensureAndroidPermission(): Promise<{ granted: boolean; handledFeedback: boolean }> {
    if (Capacitor.getPlatform() !== 'android') {
      return { granted: false, handledFeedback: false }
    }

    if (!Capacitor.isPluginAvailable('Contacts')) {
      await reportError('Plugin kontak tidak tersedia di APK ini, install APK terbaru.')
      return { granted: false, handledFeedback: true }
    }

    try {
      const current = await Contacts.checkPermissions()
      console.info('[useContacts] checkPermissions:', current)
      if (current.contacts === 'granted' || current.contacts === 'limited') {
        return { granted: true, handledFeedback: false }
      }

      const requested = await Contacts.requestPermissions()
      console.info('[useContacts] requestPermissions:', requested)
      if (requested.contacts === 'granted' || requested.contacts === 'limited') {
        return { granted: true, handledFeedback: false }
      }

      if (requested.contacts === 'denied') {
        await handlePermanentDenial()
        return { granted: false, handledFeedback: true }
      }

      await reportError('Izin membaca kontak ditolak. Izinkan akses kontak agar dapat memilih nomor.')
      return { granted: false, handledFeedback: true }
    } catch (e) {
      console.error('[useContacts] Contacts permission error:', e)
      const { code, message } = extractErrorDetails(e)
      if (isUnimplementedError(code, message)) {
        await reportError('Plugin kontak tidak tersedia di APK ini, install APK terbaru.')
      } else if (isMissingManifestError(message)) {
        await reportError(
          `Izin kontak belum lengkap pada APK ini (${message.trim()}). Silakan install APK terbaru.`
        )
      } else {
        await reportError(`Gagal meminta izin kontak: ${message}`)
      }
      return { granted: false, handledFeedback: true }
    }
  }

  async function requestPermissions(): Promise<boolean> {
    const result = await ensureAndroidPermission()
    return result.granted
  }

  async function pickContact(): Promise<string | null> {
    if (Capacitor.getPlatform() === 'android') {
      const perm = await ensureAndroidPermission()
      if (!perm.granted) {
        if (!perm.handledFeedback) {
          await reportError('Izin membaca kontak diperlukan.')
        }
        return null
      }

      try {
        console.info('[useContacts] Opening native contact picker...')
        const result = await Contacts.pickContact({
          projection: {
            name: true,
            phones: true
          }
        })

        const phones = result?.contact?.phones || []
        const rawPhone =
          phones.find((p) => p.number && p.number.trim().length > 0)?.number ||
          phones[0]?.number ||
          ''

        if (!rawPhone) {
          await reportError('Kontak yang dipilih tidak memiliki nomor telepon.')
          return null
        }

        const normalized = normalizePhone(rawPhone)
        if (!normalized) {
          await reportError('Nomor telepon pada kontak tidak valid.')
          return null
        }

        return normalized
      } catch (e) {
        console.error('[useContacts] Pick contact error:', e)
        const { code, message } = extractErrorDetails(e)
        if (isUnimplementedError(code, message)) {
          await reportError('Plugin kontak tidak tersedia di APK ini, install APK terbaru.')
        } else if (isMissingManifestError(message)) {
          await reportError(
            `Izin kontak belum lengkap pada APK ini (${message.trim()}). Silakan install APK terbaru.`
          )
        } else if (/permission/i.test(message)) {
          await reportError(`Izin kontak ditolak: ${message}`)
        } else {
          await reportError(`Gagal mengambil kontak: ${message}`)
        }
        return null
      }
    } else {
      // Fallback for web
      if (!('contacts' in navigator && 'ContactsManager' in window)) {
        window.alert('Fitur membaca kontak tidak didukung di browser ini.')
        return null
      }
      try {
        const props = ['name', 'tel']
        const opts = { multiple: false }
        const contacts = await (navigator as any).contacts.select(props, opts)

        if (contacts && contacts.length > 0) {
          const telList: string[] = contacts[0].tel || []
          const rawPhone = telList.find((t) => t && t.trim().length > 0) || telList[0] || ''
          if (!rawPhone) {
            window.alert('Kontak yang dipilih tidak memiliki nomor telepon.')
            return null
          }
          const normalized = normalizePhone(rawPhone)
          if (!normalized) {
            window.alert('Nomor telepon pada kontak tidak valid.')
            return null
          }
          return normalized
        }
        return null
      } catch (e) {
        console.error('[useContacts] Web contacts error:', e)
        const err = e as { name?: string; message?: string }
        const name = err?.name || ''
        const message = err?.message || String(e)
        if (name !== 'AbortError') {
          window.alert(`Gagal membaca kontak: ${message}`)
        }
        return null
      }
    }
  }

  return {
    pickContact,
    requestPermissions,
    normalizePhone
  }
}
