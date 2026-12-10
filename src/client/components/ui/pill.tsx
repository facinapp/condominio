export function Pill(props: { bg: string; color: string; label: string }) {
  return <span class="pill" style={{ background: props.bg, color: props.color }}>{props.label}</span>;
}
