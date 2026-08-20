import { LayoutDashboard, Building2, TrendingUp, Archive, HelpCircle, LogOut, Sparkles, FileText, Printer, X, Trash2, AlertTriangle, LineChart, Percent, Calculator, Globe2 } from 'lucide-react';
import { useState } from 'react';
import type { MarketData, Property } from '../types';
import { estudioAGeoJSON } from '../utils/geo';
import { zonaDeFila } from '../utils/normalizarZona';
import { diasEnMercado } from '../utils/mercado';

interface SidebarProps {
  currentView: string;
  onViewChange: (view: string) => void;
  data: MarketData;
  onPrint?: () => void;
  isOpen?: boolean;
  onClose?: () => void;
  isOutliersExcluded?: boolean;
  nAtipicos?: number;
  onToggleOutliers?: () => void;
  onClearData?: () => void;
}

export default function Sidebar({ currentView, onViewChange, data, onPrint, isOpen, onClose, isOutliersExcluded, nAtipicos = 0, onToggleOutliers, onClearData }: SidebarProps) {
  const [isGenerating, setIsGenerating] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [avisoGeo, setAvisoGeo] = useState<string | null>(null);

  const descargar = (contenido: string, nombre: string, mime: string) => {
    const blob = new Blob([contenido], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', nombre);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Exporta el estudio como capa SIG: un punto por zona (colonia + municipio),
  // no por anuncio — los anuncios no traen coordenadas. Las zonas sin centroide
  // conocido quedan fuera del archivo a propósito y se avisan aquí; ver
  // src/utils/geo.ts.
  const exportarGeoJSON = async () => {
    setIsGenerating(true);
    try {
      const geo = await estudioAGeoJSON(data?.properties || []);
      const fecha = new Date().toISOString().slice(0, 10);
      descargar(
        JSON.stringify(geo, null, 2),
        `Estudio_Mercado_Ags_zonas_${fecha}.geojson`,
        'application/geo+json',
      );
      const suma = (motivo: string) =>
        geo.metadata.zonas_sin_centroide
          .filter((z) => z.motivo === motivo)
          .reduce((t, z) => t + z.n_anuncios, 0);
      const sinCentroide = suma('sin_centroide');
      const sinColonia = suma('zona_no_identificada');
      setAvisoGeo(
        [
          `${geo.metadata.zonas_exportadas} zonas · ${geo.metadata.anuncios_exportados} anuncios exportados`,
          sinCentroide > 0 ? `${sinCentroide} en colonias sin centroide conocido` : '',
          sinColonia > 0 ? `${sinColonia} sin colonia identificable` : '',
        ]
          .filter(Boolean)
          .join(' · '),
      );
    } catch (error) {
      console.error('Error exportando GeoJSON:', error);
      setAvisoGeo('No se pudo generar el GeoJSON.');
    } finally {
      setIsGenerating(false);
    }
  };

  // CSV del recorte activo (App pasa el mismo conjunto que ven las gráficas, así
  // que lo exportado coincide con lo que muestra el informe).
  // Regla del proyecto (ver README y utils/format.ts):
  // los datos guardan NÚMEROS y el formato es solo de presentación. Aquí eso es
  // funcional, no cosmético: el precio/m² se exportaba como "$22,917.00" y
  // entraba a Excel como TEXTO, así que no se podía promediar, ordenar ni
  // graficar — justo lo primero que se hace con esa columna.
  const exportarCsv = () => {
    setIsGenerating(true);

    try {
      const properties = data?.properties || [];

      const headers = [
        'ID', 'Proyecto', 'Ubicacion', 'Colonia', 'Municipio', 'Zona_confiable',
        'Operacion', 'Etapa', 'Precio_Total', 'Area_m2', 'Lote_m2', 'Precio_por_m2',
        'Recamaras', 'Banos', 'Estacionamientos', 'CP',
        'Dias_en_mercado', 'Dias_es_minimo', 'Fecha_publicacion', 'Primera_vez_visto',
        'Ultima_vez_visto', 'Fecha_importacion', 'Amenidades', 'URL',
      ];

      const texto = (v: string | null | undefined) =>
        v === null || v === undefined ? '' : `"${String(v).replace(/"/g, '""')}"`;
      // Los numéricos van SIN comillas ni símbolo: así llegan como número.
      const num = (v: number | null | undefined) =>
        v === null || v === undefined || !Number.isFinite(v) ? '' : String(v);

      const rows = properties.map((p: Property) => {
        const z = zonaDeFila(p);
        const pricePerSqm = p.sqm > 0 ? Math.round(p.price / p.sqm) : null;
        const dias = diasEnMercado(p);

        return [
          num(p.id),
          texto(p.project),
          texto(p.location),
          texto(z.colonia),
          texto(z.municipio),
          z.confiable ? 'si' : 'no',
          texto(p.operation),
          texto(p.status),
          num(p.price),
          num(p.sqm),
          num(p.lotSqm),
          num(pricePerSqm),
          num(p.bedrooms),
          num(p.bathrooms),
          num(p.parking),
          texto(p.postalCode),
          num(dias?.dias ?? null),
          dias ? (dias.esMinimo ? 'si' : 'no') : '',
          texto(p.fechaPublicacion),
          texto(p.primeraVezVisto),
          texto(p.ultimaVezVisto),
          texto(p.importedAt),
          texto(Array.isArray(p.amenities) ? p.amenities.map((a: string) => a.replace(/_/g, ' ')).join(', ') : ''),
          texto(p.url),
        ].join(',');
      });

      // BOM para que Excel abra el UTF-8 con acentos correctos.
      const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\n');
      const fecha = new Date().toISOString().slice(0, 10);
      descargar(csvContent, `Estudio_Mercado_Ags_${fecha}.csv`, 'text/csv;charset=utf-8;');
    } catch (error) {
      console.error('Error exportando el CSV:', error);
    } finally {
      setIsGenerating(false);
    }
  };

  const navItems = [
    { id: 'dashboard', label: 'Panel', icon: LayoutDashboard },
    { id: 'inventory', label: 'Inventario', icon: Building2 },
    { id: 'yield', label: 'Rendimiento', icon: TrendingUp },
    { id: 'caprate', label: 'Renta y cap rate', icon: Percent },
    { id: 'hedonic', label: 'Valuación hedónica', icon: Calculator },
    { id: 'trends', label: 'Tendencias', icon: LineChart },
    { id: 'archive', label: 'Archivo', icon: Archive },
    { id: 'import', label: 'Importar', icon: Sparkles },
  ];

  return (
    <aside className={`h-screen w-64 fixed left-0 top-0 z-40 bg-[#f6f3ee] flex flex-col py-8 shadow-none border-none print:hidden transition-transform duration-300 ease-in-out ${isOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}`}>
      <div className="px-6 mb-10 flex justify-between items-start">
        <div>
          <h1 className="font-headline font-extrabold text-[#745853] text-xl tracking-tight">Archivist AI</h1>
          <p className="text-[10px] uppercase tracking-[0.2em] text-stone-400 font-bold mt-1">Inteligencia de mercado v1.0</p>
        </div>
        <button 
          onClick={onClose}
          className="md:hidden p-1 text-stone-500 hover:bg-[#e5e2dd] rounded-lg transition-colors"
        >
          <X size={20} />
        </button>
      </div>
      <nav className="flex-1 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = currentView === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onViewChange(item.id)}
              className={`w-full text-left py-3 pl-6 flex items-center gap-3 transition-all duration-300 ${
                isActive
                  ? 'text-[#00423c] font-bold bg-[#ffffff] rounded-r-full translate-x-1'
                  : 'text-stone-500 hover:bg-[#e5e2dd]'
              }`}
            >
              <Icon size={20} />
              <span className="font-body text-sm font-semibold tracking-wide">{item.label}</span>
            </button>
          );
        })}
      </nav>
      
      <div className="px-6 mt-4 mb-4">
        <label
          className="flex items-center justify-between cursor-pointer group bg-white p-3 rounded-xl border border-stone-200 shadow-sm hover:border-stone-300 transition-colors"
          title={
            nAtipicos > 0
              ? `${nAtipicos} anuncios fuera de la banda de vivienda ($8k-$60k/m²) o muy dispersos en su tramo de superficie. La barra de filtros los lista uno por uno.`
              : 'No se detectaron anuncios atípicos en el inventario.'
          }
        >
          <div className="flex items-center gap-2">
            <Sparkles size={16} className={isOutliersExcluded ? 'text-[#f59e0b]' : 'text-stone-400'} />
            <span className="text-xs font-bold text-stone-600">
              Excluir atípicos
              {nAtipicos > 0 && <span className="ml-1 text-stone-400 font-medium">({nAtipicos})</span>}
            </span>
          </div>
          <div className="relative">
            <input 
              type="checkbox" 
              className="sr-only" 
              checked={isOutliersExcluded}
              onChange={onToggleOutliers}
            />
            <div className={`block w-10 h-6 rounded-full transition-colors ${isOutliersExcluded ? 'bg-[#00423c]' : 'bg-stone-300'}`}></div>
            <div className={`dot absolute left-1 top-1 bg-white w-4 h-4 rounded-full transition-transform ${isOutliersExcluded ? 'transform translate-x-4' : ''}`}></div>
          </div>
        </label>
      </div>

      <div className="px-6 mt-auto space-y-3">
        <button
          onClick={exportarCsv}
          disabled={isGenerating}
          className="w-full bg-[#00423c] text-white py-3 rounded-xl font-bold text-sm hover:opacity-90 transition-opacity disabled:opacity-50 flex items-center justify-center gap-2"
          title="Exporta el recorte activo de la barra de filtros, con los valores como número para poder calcular en la hoja"
        >
          <FileText size={16} />
          {isGenerating ? 'Generando…' : 'Descargar CSV'}
        </button>
        <button
          onClick={exportarGeoJSON}
          disabled={isGenerating}
          className="w-full bg-white border-2 border-[#00423c] text-[#00423c] py-2.5 rounded-xl font-bold text-sm hover:bg-stone-50 transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
          title="Capa para SIG del recorte activo: un punto por colonia (centroide DENUE/INEGI), con las métricas de la zona"
        >
          <Globe2 size={16} />
          Exportar GeoJSON (zonas)
        </button>
        {avisoGeo && <p className="text-[11px] text-stone-500 leading-snug">{avisoGeo}</p>}
        <button
          onClick={onPrint || (() => window.print())}
          className="w-full bg-white border-2 border-[#00423c] text-[#00423c] py-2.5 rounded-xl font-bold text-sm hover:bg-stone-50 transition-colors flex items-center justify-center gap-2"
        >
          <Printer size={16} />
          Imprimir o guardar en PDF
        </button>
        <button
          onClick={() => setShowClearConfirm(true)}
          className="w-full bg-red-50 text-red-600 py-2.5 rounded-xl font-bold text-sm hover:bg-red-100 transition-colors flex items-center justify-center gap-2 mt-4"
        >
          <Trash2 size={16} />
          Empezar un estudio nuevo
        </button>
      </div>

      {showClearConfirm && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 px-4">
          <div className="bg-white rounded-2xl p-6 max-w-sm w-full shadow-xl">
            <div className="flex items-center gap-3 text-red-600 mb-4">
              <AlertTriangle size={24} />
              <h3 className="font-bold text-lg">¿Limpiar la mesa de trabajo?</h3>
            </div>
            <p className="text-stone-600 text-sm mb-6">
              ¿Estás seguro de limpiar la mesa de trabajo? Asegúrate de haber guardado tu estudio en el Archive primero.
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setShowClearConfirm(false)}
                className="flex-1 py-2 rounded-lg font-bold text-sm bg-stone-100 text-stone-700 hover:bg-stone-200 transition-colors"
              >
                Cancelar
              </button>
              <button
                onClick={() => {
                  onClearData?.();
                  setShowClearConfirm(false);
                }}
                className="flex-1 py-2 rounded-lg font-bold text-sm bg-red-600 text-white hover:bg-red-700 transition-colors"
              >
                Limpiar Datos
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
