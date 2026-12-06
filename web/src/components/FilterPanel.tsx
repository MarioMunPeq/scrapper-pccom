import { useMemo, useState, type CSSProperties } from 'react'
import { Check, ChevronRight, Search, X } from 'lucide-react'
import {
  countActiveFilters,
  filterOptions,
  priceBounds,
  priceHistogram,
  type Filters,
  type FilterGroup,
  type Product,
} from '../lib/data'
import { formatNumber } from '../lib/format'

interface FilterPanelProps {
  products: Product[]
  filters: Filters
  favorites: Set<string>
  onChange: (filters: Filters) => void
  onClear: () => void
  hideHead?: boolean
}

type SectionKey = 'price' | FilterGroup | 'shortcuts'

function toggled(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value]
}

const PRICE_STEP = 250

/** Acepta "1.500", "1500" o "1.500,50"; el punto es separador de miles. */
function numeric(value: string): number | null {
  const text = value.trim().replace(/[\s\u00a0.]/g, '').replace(',', '.')
  if (!text) return null
  const parsed = Number(text)
  return Number.isFinite(parsed) ? parsed : null
}

function snapDown(value: number): number {
  return Math.max(0, Math.floor(value / PRICE_STEP) * PRICE_STEP)
}

function snapUp(value: number): number {
  return Math.max(PRICE_STEP, Math.ceil(value / PRICE_STEP) * PRICE_STEP)
}

export default function FilterPanel({
  products,
  filters,
  favorites,
  onChange,
  onClear,
  hideHead = false,
}: FilterPanelProps) {
  const [allBrands, setAllBrands] = useState(false)
  const [minDraft, setMinDraft] = useState<string | null>(null)
  const [maxDraft, setMaxDraft] = useState<string | null>(null)
  const [activeHandle, setActiveHandle] = useState<'min' | 'max'>('max')
  const [openGroups, setOpenGroups] = useState<Record<SectionKey, boolean>>({
    price: true,
    cpuFamilies: true,
    rams: false,
    ssds: false,
    brands: false,
    shortcuts: false,
  })
  const activeCount = countActiveFilters(filters)
  const bounds = useMemo(() => priceBounds(products), [products])
  const activeMin = numeric(filters.minPrice)
  const activeMax = numeric(filters.maxPrice)
  // Dominio del slider: múltiplos de 250 que cubren el catálogo y cualquier
  // límite activo que se salga de esos extremos.
  const domainMin = Math.min(
    bounds.min,
    activeMin !== null ? snapDown(activeMin) : bounds.min
  )
  const domainMax = Math.max(
    bounds.max,
    activeMax !== null ? snapUp(activeMax) : bounds.max
  )
  const selectedMin = activeMin ?? bounds.min
  const selectedMax = activeMax ?? bounds.max
  const low = Math.min(selectedMin, selectedMax)
  const high = Math.max(selectedMin, selectedMax)
  const minText = minDraft ?? formatNumber(Math.round(low))
  const maxText = maxDraft ?? formatNumber(Math.round(high))

  const bins = 28
  const histogram = useMemo(
    () => priceHistogram(products, bins, bounds.min, bounds.max),
    [products, bounds.min, bounds.max]
  )
  const histogramMax = Math.max(1, ...histogram)

  const groups: { group: FilterGroup; title: string; label: (value: string) => string }[] = [
    { group: 'cpuFamilies', title: 'Procesador', label: (value) => value },
    { group: 'rams', title: 'Memoria RAM', label: (value) => value },
    { group: 'ssds', title: 'Almacenamiento', label: (value) => value },
    { group: 'brands', title: 'Marca', label: (value) => value },
  ]

  const optionsByGroup = useMemo(() => {
    const map = {} as Record<FilterGroup, ReturnType<typeof filterOptions>>
    for (const { group } of groups) {
      map[group] = filterOptions(products, filters, favorites, group)
    }
    return map
  }, [products, filters, favorites])

  const update = (patch: Partial<Filters>) => onChange({ ...filters, ...patch })

  const setPrice = (min: number, max: number, handle: 'min' | 'max' = 'min') => {
    let nextMin = Math.min(domainMax, Math.max(domainMin, Math.min(min, max)))
    let nextMax = Math.min(domainMax, Math.max(domainMin, Math.max(min, max)))
    if (nextMax - nextMin < PRICE_STEP) {
      if (handle === 'min') nextMin = Math.max(domainMin, nextMax - PRICE_STEP)
      else nextMax = Math.min(domainMax, nextMin + PRICE_STEP)
    }
    onChange({
      ...filters,
      minPrice: nextMin <= bounds.min ? '' : String(nextMin),
      maxPrice: nextMax >= bounds.max ? '' : String(nextMax),
    })
  }

  const commitMin = (raw: string) => {
    setMinDraft(null)
    const value = numeric(raw)
    if (value !== null) setPrice(Math.min(value, high - PRICE_STEP), high, 'min')
  }

  const commitMax = (raw: string) => {
    setMaxDraft(null)
    const value = numeric(raw)
    if (value !== null) setPrice(low, Math.max(value, low + PRICE_STEP), 'max')
  }

  const toggleGroup = (key: SectionKey) =>
    setOpenGroups((current) => ({ ...current, [key]: !current[key] }))

  const switchRows: { key: keyof Filters; label: string }[] = [
    { key: 'onlyDiscount', label: 'Solo bajo el PVPR' },
    { key: 'onlyMin', label: 'En mínimo histórico' },
    { key: 'onlyRecentDrop', label: 'Bajada en el último scrape' },
    { key: 'onlyFavorites', label: 'Solo favoritos' },
    { key: 'showDiscontinued', label: 'Incluir descatalogados' },
  ]

  return (
    <div className="filters__inner">
      {!hideHead && (
        <div className="filters__head">
          <span className="filters__title">Filtros {activeCount > 0 ? `· ${activeCount}` : ''}</span>
          {activeCount > 0 && (
            <button type="button" className="filters__clear" onClick={onClear}>
              Limpiar
            </button>
          )}
        </div>
      )}

      <section className="filter-group" aria-label="Buscar">
        <div className="search-field">
          <Search className="search-field__icon" size={15} strokeWidth={1.7} aria-hidden="true" />
          <input
            type="text"
            value={filters.search}
            placeholder="Buscar nombre, CPU o marca"
            aria-label="Buscar productos"
            onChange={(event) => update({ search: event.target.value })}
          />
          {filters.search && (
            <button
              type="button"
              className="search-field__clear"
              aria-label="Borrar búsqueda"
              onClick={() => update({ search: '' })}
            >
              <X size={14} strokeWidth={1.8} />
            </button>
          )}
        </div>
      </section>

      <section className="filter-group" aria-labelledby="filter-price">
        <div className="filter-group__head">
          <button
            type="button"
            className="filter-group__toggle"
            aria-expanded={openGroups.price}
            aria-controls="filter-price-body"
            onClick={() => toggleGroup('price')}
          >
            <ChevronRight
              className="filter-group__chevron"
              size={14}
              strokeWidth={1.8}
              aria-hidden="true"
            />
            <span className="filter-group__title" id="filter-price">
              Precio
            </span>
          </button>
        </div>
        {openGroups.price && (
          <div className="price-range" id="filter-price-body">
            <div className="price-range__values">
              <label className="price-input">
                <span className="price-input__label">Mín.</span>
                <span className="price-input__box">
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    value={minText}
                    aria-label="Precio mínimo"
                    onChange={(event) => setMinDraft(event.target.value)}
                    onFocus={() => setMinDraft(String(Math.round(low)))}
                    onBlur={(event) => commitMin(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        commitMin(event.currentTarget.value)
                        event.currentTarget.blur()
                      }
                    }}
                  />
                  <span aria-hidden="true">€</span>
                </span>
              </label>
              <label className="price-input">
                <span className="price-input__label">Máx.</span>
                <span className="price-input__box">
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    value={maxText}
                    aria-label="Precio máximo"
                    onChange={(event) => setMaxDraft(event.target.value)}
                    onFocus={() => setMaxDraft(String(Math.round(high)))}
                    onBlur={(event) => commitMax(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        commitMax(event.currentTarget.value)
                        event.currentTarget.blur()
                      }
                    }}
                  />
                  <span aria-hidden="true">€</span>
                </span>
              </label>
            </div>
            <div className="histogram" aria-hidden="true">
              {histogram.map((count, index) => {
                const binFrom = bounds.min + (index / bins) * (bounds.max - bounds.min)
                const binTo = bounds.min + ((index + 1) / bins) * (bounds.max - bounds.min)
                const active = binTo >= low && binFrom <= high
                return (
                  <span
                    key={index}
                    className={`histogram__bar${active ? ' is-active' : ''}`}
                    style={{ height: `${Math.max(4, (count / histogramMax) * 100)}%` }}
                  />
                )
              })}
            </div>
            <div className="range-slider">
              <span className="range-slider__track" aria-hidden="true" />
              <span
                className="range-slider__fill"
                aria-hidden="true"
                style={
                  {
                    '--range-low': (low - domainMin) / Math.max(1, domainMax - domainMin),
                    '--range-high': (high - domainMin) / Math.max(1, domainMax - domainMin),
                  } as CSSProperties
                }
              />
              <input
                type="range"
                min={domainMin}
                max={domainMax}
                step={PRICE_STEP}
                value={low}
                aria-label="Precio mínimo"
                onPointerDown={() => setActiveHandle('min')}
                onFocus={() => setActiveHandle('min')}
                onChange={(event) => {
                  setActiveHandle('min')
                  setPrice(Number(event.target.value), high, 'min')
                }}
                style={{ zIndex: activeHandle === 'min' ? 3 : 1 }}
              />
              <input
                type="range"
                min={domainMin}
                max={domainMax}
                step={PRICE_STEP}
                value={high}
                aria-label="Precio máximo"
                onPointerDown={() => setActiveHandle('max')}
                onFocus={() => setActiveHandle('max')}
                onChange={(event) => {
                  setActiveHandle('max')
                  setPrice(low, Number(event.target.value), 'max')
                }}
                style={{ zIndex: activeHandle === 'max' ? 3 : 2 }}
              />
            </div>
          </div>
        )}
      </section>

      {groups.map(({ group, title, label }) => {
        const options = optionsByGroup[group]
        const visible = group === 'brands' && !allBrands ? options.slice(0, 8) : options
        if (!options.length) return null
        const open = openGroups[group]
        return (
          <section className="filter-group" key={group}>
            <div className="filter-group__head">
              <button
                type="button"
                className="filter-group__toggle"
                aria-expanded={open}
                aria-controls={`filter-${group}`}
                onClick={() => toggleGroup(group)}
              >
                <ChevronRight
                  className="filter-group__chevron"
                  size={14}
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
                <span className="filter-group__title">{title}</span>
              </button>
            </div>
            {open && (
              <>
                <div
                  className={`filter-group__body${group === 'brands' && allBrands ? ' filter-scroll' : ''}`}
                  id={`filter-${group}`}
                >
                  {visible.map((option) => {
                    const checked = filters[group].includes(option.value)
                    const disabled = option.count === 0 && !checked
                    return (
                      <label
                        key={option.value}
                        className={`check-row${disabled ? ' is-disabled' : ''}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={disabled}
                          onChange={() =>
                            update({
                              [group]: toggled(filters[group], option.value),
                            } as Partial<Filters>)
                          }
                        />
                        <span className="check-row__box">
                          <Check size={12} strokeWidth={3} aria-hidden="true" />
                        </span>
                        <span className="check-row__text">{label(option.value)}</span>
                        <span className="check-row__count">{option.count}</span>
                      </label>
                    )
                  })}
                </div>
                {group === 'brands' && options.length > 8 && (
                  <button
                    type="button"
                    className="filter-more"
                    onClick={() => setAllBrands((current) => !current)}
                  >
                    {allBrands ? 'Ver menos' : `Ver las ${options.length} marcas`}
                  </button>
                )}
              </>
            )}
          </section>
        )
      })}

      <section className="filter-group" aria-labelledby="filter-shortcuts">
        <div className="filter-group__head">
          <button
            type="button"
            className="filter-group__toggle"
            aria-expanded={openGroups.shortcuts}
            aria-controls="filter-shortcuts"
            onClick={() => toggleGroup('shortcuts')}
          >
            <ChevronRight
              className="filter-group__chevron"
              size={14}
              strokeWidth={1.8}
              aria-hidden="true"
            />
            <span className="filter-group__title" id="filter-shortcuts">
              Atajos
            </span>
          </button>
        </div>
        {openGroups.shortcuts && (
          <div className="filter-group__body">
            <p className="filter-note">
              Filtros rápidos que quedan guardados en la URL y puedes compartir: pvpr (bajo el
              PVPR), minhist (mínimo histórico), drop (bajada reciente), fav (favoritos) y disc
              (con descatalogados).
            </p>
            {switchRows.map((row) => {
              const checked = Boolean(filters[row.key])
              return (
                <button
                  key={row.key}
                  type="button"
                  className="switch-row"
                  role="switch"
                  aria-checked={checked}
                  onClick={() => update({ [row.key]: !checked } as Partial<Filters>)}
                >
                  <span>{row.label}</span>
                  <span className="switch" aria-checked={checked} aria-hidden="true">
                    <span className="switch__thumb" />
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}
