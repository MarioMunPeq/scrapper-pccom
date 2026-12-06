import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'

export const COMPARE_KEY = 'compare'
export const COMPARE_MAX = 4

interface CompareContextValue {
  selected: string[]
  isFull: boolean
  isSelected: (sku: string) => boolean
  toggle: (sku: string) => void
  remove: (sku: string) => void
  clear: () => void
}

const CompareContext = createContext<CompareContextValue | null>(null)

function cleanSelection(values: unknown): string[] {
  if (!Array.isArray(values)) return []
  const result: string[] = []
  for (const value of values) {
    if (typeof value !== 'string' || !value.trim()) continue
    if (result.includes(value)) continue
    result.push(value)
    if (result.length === COMPARE_MAX) break
  }
  return result
}

function loadSelection(): string[] {
  try {
    const raw = window.sessionStorage.getItem(COMPARE_KEY)
    if (!raw) return []
    return cleanSelection(JSON.parse(raw))
  } catch {
    return []
  }
}

function saveSelection(selected: string[]): void {
  try {
    window.sessionStorage.setItem(COMPARE_KEY, JSON.stringify(selected))
  } catch {
    /* sessionStorage puede estar bloqueado; la selección sigue en memoria */
  }
}

export function CompareProvider({ children }: { children: ReactNode }) {
  const [selected, setSelected] = useState<string[]>(loadSelection)

  useEffect(() => {
    saveSelection(selected)
  }, [selected])

  const toggle = useCallback((sku: string) => {
    setSelected((current) => {
      if (current.includes(sku)) return current.filter((item) => item !== sku)
      if (current.length >= COMPARE_MAX) return current
      return [...current, sku]
    })
  }, [])

  const remove = useCallback((sku: string) => {
    setSelected((current) => current.filter((item) => item !== sku))
  }, [])

  const clear = useCallback(() => setSelected([]), [])

  const value = useMemo<CompareContextValue>(
    () => ({
      selected,
      isFull: selected.length >= COMPARE_MAX,
      isSelected: (sku: string) => selected.includes(sku),
      toggle,
      remove,
      clear,
    }),
    [selected, toggle, remove, clear]
  )

  return <CompareContext.Provider value={value}>{children}</CompareContext.Provider>
}

export function useCompare(): CompareContextValue {
  const context = useContext(CompareContext)
  if (!context) {
    throw new Error('useCompare debe usarse dentro de CompareProvider')
  }
  return context
}
