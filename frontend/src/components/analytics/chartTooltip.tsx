// Recharts' tooltip is white by default: follow the theme tokens. Names and values are in the ink colour,
// as a home's colour can be too dark to read on the dark surface; a dot keeps the colour.
export const tooltipProps = {
  contentStyle: {
    background: 'rgb(var(--surface))',
    border: '1px solid rgb(var(--line))',
    borderRadius: 8,
    fontSize: 13,
  },
  labelStyle: { color: 'rgb(var(--ink))', fontWeight: 600 },
  itemStyle: { color: 'rgb(var(--ink))' },
};

// One tooltip line. It goes in the value: Recharts only prints a name that is plain text.
export function tooltipLine(name: string | undefined, value: string, color?: string) {
  return (
    <>
      <span className="inline-block w-2.5 h-2.5 rounded-full mr-1.5" style={{ backgroundColor: color }} />
      {name}: {value}
    </>
  );
}
