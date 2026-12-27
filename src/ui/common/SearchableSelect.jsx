import { Children, isValidElement, useEffect, useId, useMemo, useRef, useState } from 'react';

/**
 * Extract normalized option items from either an explicit `options` array or
 * JSX `<option>` / `<optgroup>` children so any native `<select>` can be
 * upgraded to a searchable dropdown cleanly.
 */
function normalizeOptions(options, children) {
  if (Array.isArray(options)) {
    return options.map((opt) => (
      typeof opt === 'string' || typeof opt === 'number'
        ? { value: String(opt), label: String(opt), group: '', disabled: false, keywords: '' }
        : {
          value: String(opt.value ?? ''),
          label: String(opt.label ?? opt.value ?? ''),
          group: opt.group ? String(opt.group) : '',
          disabled: !!opt.disabled,
          keywords: opt.keywords ? String(opt.keywords) : ''
        }
    ));
  }
  const out = [];
  const visit = (nodes, group = '') => {
    Children.forEach(nodes, (child) => {
      if (!isValidElement(child)) return;
      if (child.type === 'optgroup') {
        visit(child.props.children, String(child.props.label || ''));
      } else if (child.type === 'option') {
        const text = Children.toArray(child.props.children)
          .map((c) => (typeof c === 'string' || typeof c === 'number' ? String(c) : ''))
          .join('')
          .trim();
        const val = child.props.value !== undefined ? String(child.props.value) : text;
        out.push({
          value: val,
          label: text || val,
          group,
          disabled: !!child.props.disabled,
          keywords: ''
        });
      } else if (child.props?.children) {
        visit(child.props.children, group);
      }
    });
  };
  visit(children);
  return out;
}

/**
 * Accessible searchable dropdown replacement for native `<select>`.
 * Supports instant type-to-filter search, optgroups, ArrowUp/ArrowDown/Enter/Esc
 * keyboard navigation, and automatic upward flip near the viewport bottom.
 */
export function SearchableSelect({
  value,
  onChange,
  options,
  children,
  placeholder = 'Select…',
  searchPlaceholder = 'Search…',
  'aria-label': ariaLabel,
  disabled = false,
  className = '',
  id
}) {
  const autoId = useId();
  const listboxId = `${id || autoId}-listbox`;
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const searchRef = useRef(null);
  const listRef = useRef(null);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const [dropUp, setDropUp] = useState(false);

  const items = useMemo(() => normalizeOptions(options, children), [options, children]);
  const strValue = value === null || value === undefined ? '' : String(value);

  const selectedItem = useMemo(
    () => items.find((it) => it.value === strValue) || null,
    [items, strValue]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    const terms = q.split(/\s+/).filter(Boolean);
    return items.filter((it) => {
      const hay = `${it.label} ${it.group} ${it.value} ${it.keywords}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }, [items, query]);

  // Keep active highlight valid & centered on selected option when opening.
  useEffect(() => {
    if (!open) return;
    const idx = filtered.findIndex((it) => !it.disabled && it.value === strValue);
    if (idx >= 0) {
      setActiveIdx(idx);
    } else {
      const firstEnabled = filtered.findIndex((it) => !it.disabled);
      setActiveIdx(firstEnabled >= 0 ? firstEnabled : 0);
    }
  }, [open, filtered, strValue]);

  // Focus search input and choose downward vs upward placement when opened.
  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    if (rootRef.current) {
      const rect = rootRef.current.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      setDropUp(spaceBelow < 240 && rect.top > spaceBelow);
    }
    const raf = requestAnimationFrame(() => searchRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [open]);

  // Close on outside click or pointerdown.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, [open]);

  // Keep active option scrolled into view.
  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector(`[data-opt-idx="${activeIdx}"]`);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [open, activeIdx]);

  const selectOption = (item) => {
    if (!item || item.disabled) return;
    setOpen(false);
    triggerRef.current?.focus();
    if (onChange) {
      onChange({ target: { value: item.value }, value: item.value });
    }
  };

  const moveActive = (delta) => {
    if (!filtered.length) return;
    let next = activeIdx;
    for (let step = 0; step < filtered.length; step++) {
      next = (next + delta + filtered.length) % filtered.length;
      if (!filtered[next].disabled) {
        setActiveIdx(next);
        return;
      }
    }
  };

  const onSearchKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveActive(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveActive(-1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (filtered[activeIdx]) selectOption(filtered[activeIdx]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  // Group filtered options while preserving original indices for keyboard nav.
  const grouped = useMemo(() => {
    const sections = [];
    let currentGroup = null;
    for (let i = 0; i < filtered.length; i++) {
      const item = filtered[i];
      if (!currentGroup || currentGroup.name !== item.group) {
        currentGroup = { name: item.group, entries: [] };
        sections.push(currentGroup);
      }
      currentGroup.entries.push({ item, index: i });
    }
    return sections;
  }, [filtered]);

  return (
    <div
      ref={rootRef}
      className={`searchable-select ${open ? 'open' : ''} ${dropUp ? 'drop-up' : ''} ${className}`.trim()}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-haspopup="listbox"
        disabled={disabled}
        className="searchable-select-trigger"
        onClick={(e) => {
          e.preventDefault();
          if (!disabled) setOpen((v) => !v);
        }}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span className={`searchable-select-value ${selectedItem ? '' : 'is-placeholder'}`}>
          {selectedItem ? selectedItem.label : placeholder}
        </span>
        <span className="searchable-select-caret" aria-hidden="true">▾</span>
      </button>

      {open && (
        <div className="searchable-select-popover">
          <div className="searchable-select-search-wrap">
            <input
              ref={searchRef}
              type="search"
              className="searchable-select-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onSearchKeyDown}
              placeholder={searchPlaceholder}
              aria-label={ariaLabel ? `Search ${ariaLabel}` : 'Search options'}
            />
          </div>
          <div ref={listRef} id={listboxId} role="listbox" className="searchable-select-list">
            {grouped.length === 0 ? (
              <div className="searchable-select-empty">No matching options</div>
            ) : (
              grouped.map((sec, sIdx) => (
                <div key={`${sec.name}-${sIdx}`} className="searchable-select-group">
                  {sec.name && <div className="searchable-select-group-label">{sec.name}</div>}
                  {sec.entries.map(({ item, index }) => {
                    const isSelected = item.value === strValue;
                    const isActive = index === activeIdx;
                    return (
                      <button
                        key={`${item.value}-${index}`}
                        type="button"
                        role="option"
                        data-opt-idx={index}
                        aria-selected={isSelected}
                        disabled={item.disabled}
                        className={`searchable-select-option ${isSelected ? 'selected' : ''} ${isActive ? 'active' : ''}`}
                        onMouseEnter={() => setActiveIdx(index)}
                        onClick={() => selectOption(item)}
                      >
                        <span className="searchable-select-option-label">{item.label}</span>
                        {isSelected && <span className="searchable-select-check" aria-hidden="true">✓</span>}
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
