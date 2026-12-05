export default function GlassCard({ as: Element = 'section', className = '', children, ...props }) {
  return <Element className={`glass-card ${className}`.trim()} {...props}>{children}</Element>
}
