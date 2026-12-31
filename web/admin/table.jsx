// The staff table for admin, the developer workspace and the investor area, built on NokGridCore's Table (the same
// component the app's DataTable uses). Screens keep writing rows as <tr><td>…</td></tr>; this turns each row into a
// TableRow and each cell into a TableCell, keeping the row's click and keyboard handlers.
import { Children, Fragment, isValidElement } from 'react';
import { Table } from '@nokgridcore/ui/table';
import { TableRow } from '@nokgridcore/ui/table-row';
import { TableCell } from '@nokgridcore/ui/table-cell';
import { TableHeaderCell } from '@nokgridcore/ui/table-header-cell';

const grow = (n = 1) => ({ flex: `${n} 1 0`, width: 'auto', minWidth: 0 });
// Rows may arrive as arrays, fragments or conditionals: flatten them to the <tr> elements.
const rowsOf = rows => Children.toArray(rows).flatMap(r => (isValidElement(r) && r.type === Fragment ? rowsOf(r.props.children) : isValidElement(r) ? [r] : []));
const cellsOf = tr => Children.toArray(tr.props.children).filter(isValidElement);

// cols: column labels, or { label, grow } to make a column wider (grow 3) or narrower (grow 0.4) than the rest.
// A column with `sort: 'field'` gets a sortable header when the table has `onSort`; `sort` is the list's current order
// ('field' or '-field'). Clicking a header sorts by it (the list contract in src/server/admin/lists.js).
const colOf = c => (typeof c === 'string' || c == null ? { label: c || '', grow: 1 } : { grow: 1, ...c });
const sortState = (c, sort) => (!sort || !c.sort || sort.replace(/^-/, '') !== c.sort ? 'none' : sort.startsWith('-') ? 'descending' : 'ascending');
export function StaffTable({ cols: spec, rows, empty = 'Nothing to show.', label, sort, onSort }) {
  const cols = spec.map(colOf);
  const list = rowsOf(rows);
  return (
    <div className="tbl" role="table" aria-label={label}>
      <Table density="compact" header={
        <div className="tbl-hrow" role="row">
          {cols.map((c, i) => c.sort && onSort
            ? <TableHeaderCell key={i} role="columnheader" label={c.label} style={grow(c.grow)} sortable sortState={sortState(c, sort)} aria-sort={sortState(c, sort)}
                onSortStateChange={() => onSort(sortState(c, sort) === 'descending' ? c.sort : '-' + c.sort)} />
            : <TableHeaderCell key={i} role="columnheader" label={c.label} style={grow(c.grow)} />)}
        </div>
      }>
        {list.length ? list.map((tr, i) => {
          const { onClick, onKeyDown, tabIndex, className } = tr.props;
          return (
            <TableRow key={tr.key ?? i} role="row" tabIndex={tabIndex ?? -1} onClick={onClick} onKeyDown={onKeyDown}
              className={[className, onClick && 'row-link'].filter(Boolean).join(' ')}>
              {cellsOf(tr).map((td, j) => (
                <TableCell key={j} role="cell" data-l={cols[j]?.label || undefined} value={td.props.children}
                  className={td.props.className} style={grow(td.props.colSpan ? cols.slice(j, j + td.props.colSpan).reduce((a, c) => a + c.grow, 0) : cols[j]?.grow)} />
              ))}
            </TableRow>
          );
        }) : <TableRow role="row" tabIndex={-1}><TableCell role="cell" value={empty} style={grow()} /></TableRow>}
      </Table>
    </div>
  );
}
