import { formatDateTime } from '../lib/format'
import type { ValidationReport } from '../lib/data'

interface SiteFooterProps {
  lastUpdated: string | null
  validation: ValidationReport | null
}

export default function SiteFooter({ lastUpdated, validation }: SiteFooterProps) {
  const warnings = validation?.warnings.length ?? 0
  const validated = validation?.status === 'ok'
  return (
    <footer className="site-footer">
      <div className="container site-footer__inner">
        <p className="site-footer__left">
          <span className="site-footer__brand">tracker/5070</span> · Datos recogidos de
          PcComponentes. Proyecto independiente, sin afiliación.
        </p>
        <p className="site-footer__updated">
          <span>Última actualización {lastUpdated ? formatDateTime(lastUpdated) : '—'}</span>
          {validated && (
            <span className="site-footer__validated">
              {' '}
              · Datos validados ✓
              {warnings > 0 ? ` · ${warnings} ${warnings === 1 ? 'aviso' : 'avisos'}` : ''}
            </span>
          )}
        </p>
      </div>
    </footer>
  )
}
