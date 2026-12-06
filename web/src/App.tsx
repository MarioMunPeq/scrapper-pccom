import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Home from './pages/Home'
import Catalog from './pages/Catalog'
import Product from './pages/Product'
import Favorites from './pages/Favorites'
import BlackFriday from './pages/BlackFriday'
import Compare from './pages/Compare'
import SiteHeader from './components/SiteHeader'
import CompareTray from './components/CompareTray'
import TabBar from './components/TabBar'
import SiteFooter from './components/SiteFooter'
import StaleStrip from './components/StaleStrip'
import {
  catalogParamsFromFilters,
  catalogValueSets,
  defaultSort,
  filtersFromCatalogParams,
  initialFilters,
  loadDataset,
  loadFavoriteMeta,
  loadFavorites,
  saveFavoriteMeta,
  saveFavorites,
  sortFromParam,
  type Dataset,
  type FavoriteSaved,
  type Filters,
  type Meta,
  type SortKey,
} from './lib/data'
import { catalogHref, parseRoute, productHref, type Route } from './lib/router'
import { useCompare } from './lib/compare'
import { loadAnalysis, type Analysis } from './lib/analysis'
import {
  destroySmoothScroll,
  getLenis,
  gsap,
  initSmoothScroll,
  prefersReducedMotion,
} from './lib/motion'
import { formatDayMonth } from './lib/format'

const EMPTY_META: Meta = {
  generatedAt: '',
  lastScrape: null,
  lastScrapeTime: '',
  scrapes: [],
  totals: { entries: 0, active: 0, discontinued: 0, withPrice: 0, withPvpr: 0 },
}

function todayIso(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`
}

function LoadingView() {
  return (
    <div className="page">
      <div className="container">
        <div className="skeleton" style={{ width: '58%', height: 64, marginTop: 24 }} />
        <div className="skeleton" style={{ width: '38%', height: 20, marginTop: 20 }} />
        <div className="product-grid" aria-hidden="true" style={{ marginTop: 40 }}>
          {Array.from({ length: 9 }, (_, index) => (
            <div className="card-skeleton" key={index}>
              <div className="skeleton" style={{ width: '42%', height: 12 }} />
              <div className="skeleton" style={{ width: '92%', height: 22 }} />
              <div className="skeleton" style={{ width: '70%', height: 22 }} />
              <div className="skeleton" style={{ width: 120, height: 32, marginTop: 'auto' }} />
            </div>
          ))}
        </div>
        <p className="mono-label" role="status" style={{ marginTop: 24 }}>
          Cargando precios e histórico…
        </p>
      </div>
    </div>
  )
}

export default function App() {
  const [dataset, setDataset] = useState<Dataset | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash))
  const [filters, setFilters] = useState<Filters>({ ...initialFilters })
  const [sort, setSort] = useState<SortKey>('price-asc')
  const [defaultSortKey, setDefaultSortKey] = useState<SortKey>('price-asc')
  const [page, setPage] = useState(1)
  const [favorites, setFavorites] = useState<Set<string>>(() => loadFavorites())
  const [favoriteMeta, setFavoriteMeta] = useState<Record<string, FavoriteSaved>>(() =>
    loadFavoriteMeta()
  )
  const [originView, setOriginView] = useState<
    'home' | 'catalog' | 'favorites' | 'analysis' | 'compare'
  >('catalog')
  const [analysis, setAnalysis] = useState<Analysis | null>(null)
  const [analysisLoading, setAnalysisLoading] = useState(true)
  const [analysisError, setAnalysisError] = useState<string | null>(null)
  const [analysisAttempt, setAnalysisAttempt] = useState(0)

  const mainRef = useRef<HTMLElement>(null)
  const originRef = useRef<{ hash: string; y: number } | null>(null)
  const pendingRestore = useRef<{ hash: string; y: number } | null>(null)
  const previousRoute = useRef<Route>(route)
  const lastCatalogHash = useRef<string>('#/catalogo')
  const { selected: compareSelected } = useCompare()
  const routeKey = `${route.view}-${route.sku ?? ''}`
  const datasetRef = useRef<Dataset | null>(null)
  const filtersRef = useRef(filters)
  const sortRef = useRef(sort)
  const defaultSortRef = useRef(defaultSortKey)
  const urlTimer = useRef<number | null>(null)
  filtersRef.current = filters
  sortRef.current = sort
  defaultSortRef.current = defaultSortKey

  useEffect(() => {
    let cancelled = false
    if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual'

    loadDataset()
      .then((data) => {
        if (cancelled) return
        setDataset(data)
        datasetRef.current = data
        const current = parseRoute(window.location.hash)
        const fallbackSort = defaultSort(data.products, data.meta.scrapes)
        setDefaultSortKey(fallbackSort)
        if (current.view === 'catalog' && current.catalog) {
          const valueSets = catalogValueSets(data.products)
          setFilters(filtersFromCatalogParams(current.catalog, valueSets))
          setSort(sortFromParam(current.catalog.sort, fallbackSort))
          setPage(1)
        } else {
          setSort(fallbackSort)
        }
        setError(null)
      })
      .catch((loadError: unknown) => {
        if (cancelled) return
        setError(
          loadError instanceof Error
            ? loadError.message
            : 'Error desconocido al cargar los datos'
        )
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    setAnalysisLoading(true)
    setAnalysisError(null)
    setAnalysis(null)
    loadAnalysis()
      .then((data) => {
        if (!cancelled) setAnalysis(data)
      })
      .catch((loadError: unknown) => {
        if (cancelled) return
        setAnalysisError(
          loadError instanceof Error
            ? loadError.message
            : 'Error desconocido al cargar el análisis'
        )
      })
      .finally(() => {
        if (!cancelled) setAnalysisLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [analysisAttempt])

  useEffect(() => {
    initSmoothScroll()
    return () => destroySmoothScroll()
  }, [])

  useEffect(() => {
    const onHashChange = () => {
      const pendingTimer = urlTimer.current
      if (pendingTimer !== null) {
        window.clearTimeout(pendingTimer)
        urlTimer.current = null
      }
      const next = parseRoute(window.location.hash)
      const previous = previousRoute.current
      previousRoute.current = next
      setRoute(next)

      if (next.view === 'catalog' && next.catalog) {
        const data = datasetRef.current
        const fallbackSort = defaultSortRef.current
        if (data) {
          setFilters(
            filtersFromCatalogParams(next.catalog, catalogValueSets(data.products))
          )
        }
        setSort(sortFromParam(next.catalog.sort, fallbackSort))
        setPage(1)
      }

      const origin = originRef.current
      const restore =
        pendingRestore.current ??
        (previous.view === 'product' && origin && origin.hash === next.hash ? origin : null)
      pendingRestore.current = null

      const applyScroll = () => {
        const lenis = getLenis()
        const y = restore ? restore.y : 0
        if (lenis) lenis.scrollTo(y, { immediate: true })
        else window.scrollTo(0, y)
      }
      requestAnimationFrame(() => requestAnimationFrame(applyScroll))
    }

    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  useEffect(() => {
    const titles: Record<Route['view'], string> = {
      home: 'Resumen',
      catalog: 'Catálogo',
      product: 'Ficha de producto',
      favorites: 'Favoritos',
      'black-friday': '¿Fue real el Black Friday?',
      compare: 'Comparador',
    }
    document.title = `${titles[route.view]} · tracker/5070`
  }, [route.view])

  useEffect(() => {
    if (route.view === 'catalog') lastCatalogHash.current = window.location.hash || '#/catalogo'
  }, [route.view, route.hash])

  useEffect(() => {
    const node = mainRef.current
    if (!node || prefersReducedMotion()) return
    gsap.fromTo(node, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.35, ease: 'power2.out' })
  }, [routeKey])

  const writeCatalogUrl = useCallback(
    (nextFilters: Filters, nextSort: SortKey, immediate: boolean) => {
      const apply = () => {
        if (parseRoute(window.location.hash).view !== 'catalog') return
        const nextHash = catalogHref(
          catalogParamsFromFilters(nextFilters, nextSort, defaultSortRef.current)
        )
        if (window.location.hash !== nextHash) {
          window.history.replaceState(null, '', nextHash)
        }
      }
      const pendingTimer = urlTimer.current
      if (pendingTimer !== null) {
        window.clearTimeout(pendingTimer)
        urlTimer.current = null
      }
      if (immediate) {
        apply()
      } else {
        urlTimer.current = window.setTimeout(() => {
          urlTimer.current = null
          apply()
        }, 300)
      }
    },
    []
  )

  const flushCatalogUrl = useCallback(() => {
    const pendingTimer = urlTimer.current
    if (pendingTimer !== null) {
      window.clearTimeout(pendingTimer)
      urlTimer.current = null
    }
    if (pendingTimer === null) return
    if (parseRoute(window.location.hash).view !== 'catalog') return
    const nextHash = catalogHref(
      catalogParamsFromFilters(filtersRef.current, sortRef.current, defaultSortRef.current)
    )
    if (window.location.hash !== nextHash) {
      window.history.replaceState(null, '', nextHash)
    }
  }, [])

  const changeFilters = useCallback(
    (next: Filters) => {
      const previous = filtersRef.current
      filtersRef.current = next
      setFilters(next)
      const changed = (Object.keys(next) as (keyof Filters)[]).filter(
        (key) => next[key] !== previous[key]
      )
      const onlySearchOrPrice = changed.every(
        (key) => key === 'search' || key === 'minPrice' || key === 'maxPrice'
      )
      if (changed.length) {
        writeCatalogUrl(next, sortRef.current, !onlySearchOrPrice)
      }
    },
    [writeCatalogUrl]
  )

  const toggleFavorite = useCallback((sku: string) => {
    const removing = favorites.has(sku)
    const product = dataset?.products.find((item) => item.sku === sku)
    setFavorites((current) => {
      const next = new Set(current)
      if (next.has(sku)) next.delete(sku)
      else next.add(sku)
      saveFavorites(next)
      return next
    })
    setFavoriteMeta((current) => {
      const next = { ...current }
      if (removing) {
        delete next[sku]
      } else if (product && product.currentPrice !== null) {
        next[sku] = { date: todayIso(), price: product.currentPrice }
      }
      saveFavoriteMeta(next)
      return next
    })
  }, [dataset, favorites])

  const openProduct = useCallback((sku: string) => {
    flushCatalogUrl()
    const currentHash = window.location.hash || '#/'
    if (currentHash.startsWith('#/product/')) return
    originRef.current = { hash: currentHash, y: window.scrollY }
    setOriginView(
      currentHash.startsWith('#/favoritos')
        ? 'favorites'
        : currentHash.startsWith('#/black-friday')
          ? 'analysis'
          : currentHash.startsWith('#/comparar')
            ? 'compare'
            : currentHash === '#/' || currentHash === ''
              ? 'home'
              : 'catalog'
    )
    window.location.hash = productHref(sku)
  }, [flushCatalogUrl])

  const backFromProduct = useCallback(() => {
    const origin = originRef.current
    if (origin && origin.hash !== window.location.hash) {
      pendingRestore.current = origin
      window.location.hash = origin.hash
      return
    }
    window.location.hash = '#/catalogo'
  }, [])

  const clearFilters = useCallback(() => {
    const next = { ...initialFilters }
    filtersRef.current = next
    setFilters(next)
    setPage(1)
    writeCatalogUrl(next, sortRef.current, true)
  }, [writeCatalogUrl])

  const changeSort = useCallback(
    (next: SortKey) => {
      sortRef.current = next
      setSort(next)
      setPage(1)
      writeCatalogUrl(filtersRef.current, next, true)
    },
    [writeCatalogUrl]
  )

  const products = dataset?.products ?? []
  const meta = dataset?.meta ?? EMPTY_META
  const history = dataset?.history ?? {}
  const selected =
    route.sku && dataset
      ? dataset.products.find((product) => product.sku === route.sku) ?? null
      : null
  const series = route.sku && history[route.sku] ? history[route.sku] : []
  const lastUpdated = dataset
    ? `${dataset.meta.lastScrape ?? ''} ${dataset.meta.lastScrapeTime ?? ''}`.trim() || null
    : null
  const backLabel =
    originView === 'home'
      ? 'Volver al resumen'
      : originView === 'favorites'
        ? 'Volver a favoritos'
        : originView === 'analysis'
          ? 'Volver al análisis'
          : originView === 'compare'
            ? 'Volver al comparador'
            : 'Volver al catálogo'

  const content = useMemo(() => {
    if (loading) return <LoadingView />
    if (error) {
      return (
        <div className="page">
          <div className="container">
            <div className="fatal" role="alert">
              <p className="eyebrow">Error de datos</p>
              <h1>No se han podido cargar los precios.</h1>
              <p>{error}</p>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => window.location.reload()}
              >
                Reintentar
              </button>
            </div>
          </div>
        </div>
      )
    }
    if (route.view === 'product') {
      return (
        <Product
          product={selected}
          series={series}
          products={products}
          favorites={favorites}
          isFavorite={route.sku ? favorites.has(route.sku) : false}
          backLabel={backLabel}
          onToggleFavorite={() => route.sku && toggleFavorite(route.sku)}
          onToggleFavoriteProduct={toggleFavorite}
          onOpenProduct={openProduct}
          onBack={backFromProduct}
        />
      )
    }
    if (route.view === 'catalog') {
      return (
        <Catalog
          products={products}
          meta={meta}
          filters={filters}
          sort={sort}
          favorites={favorites}
          favoriteMeta={favoriteMeta}
          page={page}
          onPageChange={setPage}
          onFiltersChange={changeFilters}
          onSortChange={changeSort}
          onToggleFavorite={toggleFavorite}
          onOpenProduct={openProduct}
          onClearFilters={clearFilters}
          onCopyLink={flushCatalogUrl}
        />
      )
    }
    if (route.view === 'favorites') {
      return (
        <Favorites
          products={products}
          favorites={favorites}
          favoriteMeta={favoriteMeta}
          onToggleFavorite={toggleFavorite}
          onOpenProduct={openProduct}
        />
      )
    }
    if (route.view === 'black-friday') {
      return (
        <BlackFriday
          analysis={analysis}
          loading={analysisLoading}
          error={analysisError}
          onRetry={() => setAnalysisAttempt((value) => value + 1)}
          onOpenProduct={openProduct}
        />
      )
    }
    if (route.view === 'compare') {
      return (
        <Compare
          skus={route.compareSkus ?? []}
          products={products}
          history={history}
          catalogBackHref={lastCatalogHash.current}
          onOpenProduct={openProduct}
        />
      )
    }
    return (
      <Home
        products={products}
        meta={meta}
        history={history}
        analysis={analysis}
        onOpenProduct={openProduct}
      />
    )
  }, [
    loading,
    error,
    route.view,
    route.sku,
    route.compareSkus,
    products,
    meta,
    history,
    analysis,
    analysisLoading,
    analysisError,
    filters,
    sort,
    favorites,
    favoriteMeta,
    page,
    selected,
    series,
    backLabel,
    toggleFavorite,
    openProduct,
    backFromProduct,
    clearFilters,
    changeSort,
    changeFilters,
    flushCatalogUrl,
  ])

  const trayVisible =
    route.view !== 'compare' && compareSelected.length > 0 && !loading && !error

  return (
    <div className={`app${trayVisible ? ' app--with-compare-tray' : ''}`}>
      <a className="skip-link" href="#main">
        Saltar al contenido
      </a>
      <SiteHeader
        view={route.view}
        favoritesCount={favorites.size}
        updatedLabel={meta.lastScrape ? formatDayMonth(meta.lastScrape) : null}
      />
      <StaleStrip lastScrape={meta.lastScrape} />
      <main
        id="main"
        ref={mainRef}
        data-route={route.view}
        className={trayVisible ? 'main--with-compare-tray' : undefined}
      >
        {content}
      </main>
      <SiteFooter lastUpdated={lastUpdated} validation={dataset?.validation ?? null} />
      <CompareTray
        products={products}
        hidden={route.view === 'compare' || loading || Boolean(error)}
      />
      <TabBar view={route.view} favoritesCount={favorites.size} />
    </div>
  )
}
