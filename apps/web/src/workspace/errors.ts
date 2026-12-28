import { toast } from 'sonner'
import { asError } from '@/lib/session'

export const failed = (e: unknown) => toast.error(asError(e))
export const safe = (action: () => void) => {
  try {
    action()
  } catch (e) {
    failed(e)
  }
}
