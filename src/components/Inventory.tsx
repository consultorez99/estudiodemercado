import { useState, useMemo, useEffect } from 'react';
import { Search, ChevronUp, ChevronDown, Pencil, Trash2, Check, X, Eraser, Filter } from 'lucide-react';
import { saveMarketData } from '../store';
import { formatPrice, formatSqm, formatShortDate } from '../utils/format';
import type { MarketData, Property } from '../types';

// Recibe el dataset COMPLETO (no el recorte de la barra de filtros): esta vista
// edita y guarda de vuelta, así que trabajar sobre un subconjunto borraría del
// estudio real todo lo que el filtro hubiera dejado fuera.
export default function Inventario({ data, onUpdateData }: { data: MarketData; onUpdateData?: (data: MarketData) => void }) {
  const [localData, setLocalData] = useState<MarketData>(data);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState('Todos');
  const [filterLocation, setFilterLocation] = useState('Todas');
  const [sortConfig, setSortConfig] = useState<{ key: string; direction: 'asc' | 'desc' } | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editForm, setEditForm] = useState<any>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);

  useEffect(() => {
    setLocalData(data);
  }, [data]);

  const persist = (updated: MarketData) => {
    setLocalData(updated);
    saveMarketData(updated);
    onUpdateData?.(updated);
  };

  const handleDelete = (id: number) => {
    if (!localData) return;
    const updated = { ...localData, properties: localData.properties.filter((p) => p.id !== id) };
    persist(updated);
    setConfirmDeleteId(null);
  };

  const handleClearAll = () => {
    persist({ ...localData, properties: [] });
    setConfirmClearAll(false);
  };

  const handleEditStart = (property: Property) => {
    setEditingId(property.id);
    setConfirmDeleteId(null);
    setEditForm({
      project: property.project,
      location: property.location,
      postalCode: property.postalCode ?? '',
      price: property.price,
      sqm: property.sqm,
      lotSqm: property.lotSqm ?? '',
      bedrooms: property.bedrooms ?? '',
      bathrooms: property.bathrooms ?? '',
      parking: property.parking ?? '',
      amenities: property.amenities.join(', '),
    });
  };

  const handleEditSave = (id: number) => {
    if (!localData) return;
    const updated = {
      ...localData,
      properties: localData.properties.map((p) =>
        p.id !== id ? p : {
          ...p,
          project: editForm.project,
          location: editForm.location,
          postalCode: editForm.postalCode || null,
          price: Number(editForm.price) || 0,
          sqm: Number(editForm.sqm) || 0,
          lotSqm: editForm.lotSqm !== '' ? Number(editForm.lotSqm) : null,
          bedrooms: editForm.bedrooms !== '' ? Number(editForm.bedrooms) : null,
          bathrooms: editForm.bathrooms !== '' ? Number(editForm.bathrooms) : null,
          parking: editForm.parking !== '' ? Number(editForm.parking) : null,
          amenities: editForm.amenities.split(',').map((a: string) => a.trim()).filter(Boolean),
        }
      ),
    };
    persist(updated);
    setEditingId(null);
  };

  const properties = localData?.properties || [];

  const processedData = useMemo(() => {
    return properties.map((p) => ({
      ...p,
      pricePerSqmNum: p.sqm > 0 ? p.price / p.sqm : 0,
    }));
  }, [properties]);

  const uniqueLocations = useMemo(
    () => Array.from(new Set<string>(properties.map((p) => p.location))).sort((a, b) => a.localeCompare(b)),
    [properties],
  );

  const filteredData = useMemo(() => {
    const term = searchTerm.toLowerCase();
    return processedData.filter((p) =>
      (p.project.toLowerCase().includes(term) || p.location.toLowerCase().includes(term)) &&
      (filterStatus === 'Todos' || p.status === filterStatus) &&
      (filterLocation === 'Todas' || p.location === filterLocation)
    );
  }, [processedData, searchTerm, filterStatus, filterLocation]);

  const sortedData = useMemo(() => {
    if (!sortConfig) return filteredData;
    return [...filteredData].sort((a, b) => {
      const av = (a as any)[sortConfig.key] ?? '';
      const bv = (b as any)[sortConfig.key] ?? '';
      if (av < bv) return sortConfig.direction === 'asc' ? -1 : 1;
      if (av > bv) return sortConfig.direction === 'asc' ? 1 : -1;
      return 0;
    });
  }, [filteredData, sortConfig]);

  // --- Selección múltiple ---
  const allFilteredSelected = filteredData.length > 0 && filteredData.every((p) => selected.has(p.id));

  const toggleSelect = (id: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setConfirmBulkDelete(false);
  };

  const toggleSelectAll = () => {
    setSelected(allFilteredSelected ? new Set() : new Set(filteredData.map((p) => p.id)));
    setConfirmBulkDelete(false);
  };

  const handleBulkDelete = () => {
    if (!localData) return;
    persist({ ...localData, properties: localData.properties.filter((p) => !selected.has(p.id)) });
    setSelected(new Set());
    setConfirmBulkDelete(false);
  };

  const requestSort = (key: string) => {
    setSortConfig(prev =>
      prev?.key === key && prev.direction === 'asc'
        ? { key, direction: 'desc' }
        : { key, direction: 'asc' }
    );
  };

  const SortableHeader = ({ label, sortKey }: { label: string; sortKey: string }) => {
    const isActive = sortConfig?.key === sortKey;
    return (
      <th className="py-4 px-4 font-bold text-xs uppercase tracking-widest text-stone-400 cursor-pointer hover:text-stone-600 transition-colors select-none text-left"
        onClick={() => requestSort(sortKey)}>
        <div className="flex items-center gap-1">
          {label}
          <span className="w-4 flex justify-center">
            {isActive ? (sortConfig.direction === 'asc' ? <ChevronUp size={14} /> : <ChevronDown size={14} />) : null}
          </span>
        </div>
      </th>
    );
  };

  const inputCls = 'w-full px-2 py-1 border border-stone-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/30';

  return (
    <div className="flex-1 flex flex-col bg-surface overflow-hidden">
      <div className="p-8 pb-4 shrink-0">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6">
          <div>
            <h2 className="font-headline font-bold text-3xl text-on-surface">Inventario Control</h2>
            <p className="text-on-surface-variant mt-2">Master property database and metrics</p>
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            <div className="relative w-full md:w-64">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <Search size={18} className="text-stone-400" />
              </div>
              <input
                type="text"
                placeholder="Search project or location..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-10 pr-4 py-2.5 bg-white border border-stone-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all"
              />
            </div>
            <div className="flex items-center gap-2">
              <Filter size={15} className="text-stone-400 shrink-0" />
              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
                className="bg-white border border-stone-200 rounded-xl px-3 py-2.5 text-sm text-stone-600 focus:outline-none focus:ring-2 focus:ring-primary/20"
                title="Filtrar por etapa"
              >
                <option value="Todos">Etapa: Todas</option>
                <option value="Preventa">Preventa</option>
                <option value="Nuevo">Nuevo</option>
                <option value="Usado">Usado</option>
              </select>
              <select
                value={filterLocation}
                onChange={(e) => setFilterLocation(e.target.value)}
                className="bg-white border border-stone-200 rounded-xl px-3 py-2.5 text-sm text-stone-600 focus:outline-none focus:ring-2 focus:ring-primary/20 max-w-48"
                title="Filtrar por zona"
              >
                <option value="Todas">Zona: Todas</option>
                {uniqueLocations.map((loc) => (
                  <option key={loc} value={loc}>{loc}</option>
                ))}
              </select>
            </div>
            {selected.size > 0 && (
              confirmBulkDelete ? (
                <div className="flex items-center gap-2 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                  <span className="text-sm text-red-700 font-medium whitespace-nowrap">¿Borrar {selected.size}?</span>
                  <button onClick={handleBulkDelete} className="p-1 rounded bg-red-100 text-red-700 hover:bg-red-200 transition-colors" title="Confirmar"><Check size={14} /></button>
                  <button onClick={() => setConfirmBulkDelete(false)} className="p-1 rounded bg-stone-100 text-stone-500 hover:bg-stone-200 transition-colors" title="Cancelar"><X size={14} /></button>
                </div>
              ) : (
                <button
                  onClick={() => setConfirmBulkDelete(true)}
                  className="flex items-center gap-2 px-4 py-2.5 bg-red-600 text-white rounded-xl text-sm font-bold hover:bg-red-700 transition-colors whitespace-nowrap"
                >
                  <Trash2 size={15} />
                  Borrar seleccionados ({selected.size})
                </button>
              )
            )}
            {confirmClearAll ? (
              <div className="flex items-center gap-2 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                <span className="text-sm text-red-700 font-medium whitespace-nowrap">¿Borrar todo?</span>
                <button onClick={handleClearAll} className="p-1 rounded bg-red-100 text-red-700 hover:bg-red-200 transition-colors"><Check size={14} /></button>
                <button onClick={() => setConfirmClearAll(false)} className="p-1 rounded bg-stone-100 text-stone-500 hover:bg-stone-200 transition-colors"><X size={14} /></button>
              </div>
            ) : (
              <button
                onClick={() => setConfirmClearAll(true)}
                disabled={properties.length === 0}
                className="flex items-center gap-2 px-4 py-2.5 bg-white border border-stone-200 rounded-xl text-sm text-stone-500 hover:bg-red-50 hover:border-red-200 hover:text-red-600 transition-all disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
              >
                <Eraser size={15} />
                Borrar todo
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-auto px-8 pb-8">
        <div className="min-w-[1380px] bg-white rounded-2xl shadow-sm border border-stone-100 overflow-hidden">
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-stone-100 bg-white">
                <th className="py-4 pl-4 pr-2 text-left w-10">
                  <input
                    type="checkbox"
                    checked={allFilteredSelected}
                    onChange={toggleSelectAll}
                    className="w-4 h-4 rounded border-stone-300 text-primary focus:ring-primary/30 cursor-pointer"
                    title={allFilteredSelected ? 'Deseleccionar todo' : 'Seleccionar todo lo filtrado'}
                  />
                </th>
                <th className="py-4 px-2 font-bold text-xs uppercase tracking-widest text-stone-400 text-left w-10">#</th>
                <th className="py-4 px-4 font-bold text-xs uppercase tracking-widest text-stone-400 text-left">Proyecto</th>
                <th className="py-4 px-4 font-bold text-xs uppercase tracking-widest text-stone-400 text-left">Ubicación</th>
                <SortableHeader label="CP" sortKey="postalCode" />
                <SortableHeader label="Precio Total" sortKey="price" />
                <SortableHeader label="Área (m²)" sortKey="sqm" />
                <SortableHeader label="Lote (m²)" sortKey="lotSqm" />
                <SortableHeader label="Rec" sortKey="bedrooms" />
                <SortableHeader label="Baños" sortKey="bathrooms" />
                <SortableHeader label="Estac" sortKey="parking" />
                <SortableHeader label="Precio/m²" sortKey="pricePerSqmNum" />
                <SortableHeader label="Importado" sortKey="importedAt" />
                <th className="py-4 px-4 font-bold text-xs uppercase tracking-widest text-stone-400 text-left">Amenidades</th>
                <th className="py-4 px-4 font-bold text-xs uppercase tracking-widest text-stone-400 text-center">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {sortedData.map((property, index) => {
                const isEditing = editingId === property.id;
                const isConfirmingDelete = confirmDeleteId === property.id;

                if (isEditing) {
                  return (
                    <tr key={property.id} className="bg-amber-50 border-y border-amber-200">
                      <td className="py-2 pl-4 pr-2"></td>
                      <td className="py-2 px-2 text-sm text-stone-400">{index + 1}</td>
                      <td className="py-2 px-4"><input className={inputCls} value={editForm.project} onChange={e => setEditForm((f: any) => ({ ...f, project: e.target.value }))} /></td>
                      <td className="py-2 px-4"><input className={inputCls} value={editForm.location} onChange={e => setEditForm((f: any) => ({ ...f, location: e.target.value }))} /></td>
                      <td className="py-2 px-4"><input className={inputCls + ' w-20'} value={editForm.postalCode} onChange={e => setEditForm((f: any) => ({ ...f, postalCode: e.target.value }))} /></td>
                      <td className="py-2 px-4"><input className={inputCls + ' w-28'} type="number" value={editForm.price} onChange={e => setEditForm((f: any) => ({ ...f, price: e.target.value }))} /></td>
                      <td className="py-2 px-4"><input className={inputCls + ' w-20'} type="number" value={editForm.sqm} onChange={e => setEditForm((f: any) => ({ ...f, sqm: e.target.value }))} /></td>
                      <td className="py-2 px-4"><input className={inputCls + ' w-20'} type="number" value={editForm.lotSqm} onChange={e => setEditForm((f: any) => ({ ...f, lotSqm: e.target.value }))} /></td>
                      <td className="py-2 px-4"><input className={inputCls + ' w-14'} type="number" value={editForm.bedrooms} onChange={e => setEditForm((f: any) => ({ ...f, bedrooms: e.target.value }))} /></td>
                      <td className="py-2 px-4"><input className={inputCls + ' w-14'} type="number" value={editForm.bathrooms} onChange={e => setEditForm((f: any) => ({ ...f, bathrooms: e.target.value }))} /></td>
                      <td className="py-2 px-4"><input className={inputCls + ' w-14'} type="number" value={editForm.parking} onChange={e => setEditForm((f: any) => ({ ...f, parking: e.target.value }))} /></td>
                      <td className="py-2 px-4 text-sm text-stone-400">auto</td>
                      <td className="py-2 px-4 text-sm text-stone-400">{formatShortDate(property.importedAt)}</td>
                      <td className="py-2 px-4"><input className={inputCls} placeholder="amenidad1, amenidad2" value={editForm.amenities} onChange={e => setEditForm((f: any) => ({ ...f, amenities: e.target.value }))} /></td>
                      <td className="py-2 px-4">
                        <div className="flex items-center justify-center gap-2">
                          <button onClick={() => handleEditSave(property.id)} className="p-1.5 rounded-lg bg-green-100 text-green-700 hover:bg-green-200 transition-colors" title="Guardar"><Check size={15} /></button>
                          <button onClick={() => setEditingId(null)} className="p-1.5 rounded-lg bg-stone-100 text-stone-500 hover:bg-stone-200 transition-colors" title="Cancelar"><X size={15} /></button>
                        </div>
                      </td>
                    </tr>
                  );
                }

                const isSelected = selected.has(property.id);

                return (
                  <tr key={property.id} className={`transition-colors hover:bg-stone-100/50 ${isSelected ? 'bg-primary/5' : index % 2 === 0 ? 'bg-white' : 'bg-stone-50/30'}`}>
                    <td className="py-4 pl-4 pr-2">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelect(property.id)}
                        className="w-4 h-4 rounded border-stone-300 text-primary focus:ring-primary/30 cursor-pointer"
                      />
                    </td>
                    <td className="py-4 px-2"><span className="text-sm text-stone-400 tabular-nums">{index + 1}</span></td>
                    <td className="py-4 px-4"><span className="font-bold text-on-surface">{property.project}</span></td>
                    <td className="py-4 px-4"><span className="text-sm text-stone-600">{property.location}</span></td>
                    <td className="py-4 px-4"><span className="text-sm text-stone-600">{property.postalCode ?? '—'}</span></td>
                    <td className="py-4 px-4"><span className="font-semibold text-primary">{formatPrice(property.price)}</span></td>
                    <td className="py-4 px-4"><span className="text-sm text-stone-600">{formatSqm(property.sqm)}</span></td>
                    <td className="py-4 px-4"><span className="text-sm text-stone-600">{property.lotSqm != null ? formatSqm(property.lotSqm) : '—'}</span></td>
                    <td className="py-4 px-4"><span className="text-sm text-stone-600">{property.bedrooms ?? '—'}</span></td>
                    <td className="py-4 px-4"><span className="text-sm text-stone-600">{property.bathrooms ?? '—'}</span></td>
                    <td className="py-4 px-4"><span className="text-sm text-stone-600">{property.parking ?? '—'}</span></td>
                    <td className="py-4 px-4"><span className="text-sm font-semibold text-stone-700">{formatPrice(property.pricePerSqmNum)}</span></td>
                    <td className="py-4 px-4"><span className="text-sm text-stone-600 whitespace-nowrap">{formatShortDate(property.importedAt)}</span></td>
                    <td className="py-4 px-4">
                      <div className="flex flex-wrap gap-1.5">
                        {property.amenities.slice(0, 3).map((amenity: string, i: number) => (
                          <span key={i} className="px-2 py-1 bg-stone-100 text-stone-600 rounded-md text-[10px] uppercase tracking-wider font-medium">{amenity}</span>
                        ))}
                        {property.amenities.length > 3 && (
                          <span className="px-2 py-1 bg-stone-100 text-stone-400 rounded-md text-[10px] uppercase tracking-wider font-medium">+{property.amenities.length - 3}</span>
                        )}
                      </div>
                    </td>
                    <td className="py-4 px-4">
                      {isConfirmingDelete ? (
                        <div className="flex items-center justify-center gap-1">
                          <span className="text-xs text-red-600 font-medium">¿Borrar?</span>
                          <button onClick={() => handleDelete(property.id)} className="p-1 rounded bg-red-100 text-red-600 hover:bg-red-200 transition-colors" title="Confirmar"><Check size={13} /></button>
                          <button onClick={() => setConfirmDeleteId(null)} className="p-1 rounded bg-stone-100 text-stone-500 hover:bg-stone-200 transition-colors" title="Cancelar"><X size={13} /></button>
                        </div>
                      ) : (
                        <div className="flex items-center justify-center gap-2">
                          <button onClick={() => handleEditStart(property)} className="p-1.5 rounded-lg text-stone-400 hover:bg-amber-100 hover:text-amber-700 transition-colors" title="Editar"><Pencil size={15} /></button>
                          <button onClick={() => setConfirmDeleteId(property.id)} className="p-1.5 rounded-lg text-stone-400 hover:bg-red-100 hover:text-red-600 transition-colors" title="Borrar"><Trash2 size={15} /></button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              {sortedData.length === 0 && (
                <tr>
                  <td colSpan={15} className="py-12 text-center text-stone-400">No properties found matching your search.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
