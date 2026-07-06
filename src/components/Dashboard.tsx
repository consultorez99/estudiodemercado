import { useState, useMemo } from 'react';
import { Filter, ArrowRight, Waves, Dumbbell, Car, Sun, Shield, TreePine, Coffee, Briefcase, Flower2, Home, CheckCircle2 } from 'lucide-react';
import { formatPrice, formatSqm, statusColor } from '../utils/format';
import type { MarketData, Property } from '../types';

const getAmenityIcon = (name: string, index: number) => {
  const props = { size: 20, className: "text-stone-400" };
  switch(name) {
    case 'pool':
    case 'indoor_pool':
    case 'heated_pool':
    case 'kids_pool': return <Waves key={index} {...props} />;
    case 'gym': return <Dumbbell key={index} {...props} />;
    case 'parking':
    case 'covered_parking':
    case 'underground_parking':
    case 'guest_parking':
    case 'outdoor_parking': return <Car key={index} {...props} />;
    case 'sun': return <Sun key={index} {...props} />;
    case 'shield':
    case 'security':
    case 'security_cameras':
    case 'controlled_access': return <Shield key={index} {...props} />;
    case 'tree':
    case 'green areas':
    case 'green_areas':
    case 'garden': return <TreePine key={index} {...props} />;
    case 'coffee': return <Coffee key={index} {...props} />;
    case 'coworking':
    case 'business_center': return <Briefcase key={index} {...props} />;
    case 'roof garden':
    case 'roof_garden':
    case 'private_roof_garden':
    case 'terrace':
    case 'balcony': return <Flower2 key={index} {...props} />;
    case 'clubhouse':
    case 'event_hall':
    case 'multi_purpose_room': return <Home key={index} {...props} />;
    default: return <CheckCircle2 key={index} {...props} />;
  }
};

export default function Dashboard({ data, onNavigate }: { data: MarketData, onNavigate: (view: string) => void }) {
  const [selectedLocation, setSelectedLocation] = useState('All');
  const [maxPrice, setMaxPrice] = useState('All');
  const [projectStage, setProjectStage] = useState('Todos');
  const [hideStagnant, setHideStagnant] = useState(false);

  const uniqueLocations = useMemo(() => {
    const locations = new Set(data.properties.map((p) => p.location));
    return ['All', ...Array.from(locations)] as string[];
  }, [data.properties]);

  const filteredData = useMemo(() => {
    return data.properties.filter((p) => {
      const matchesLocation = selectedLocation === 'All' || p.location === selectedLocation;

      let matchesPrice = true;
      if (maxPrice !== 'All') {
        const limit = Number(maxPrice);
        matchesPrice = p.price <= limit;
      }

      const matchesStage = projectStage === 'Todos' || p.status === projectStage;
      const matchesStagnant = hideStagnant ? (p.daysOnMarket === null || p.daysOnMarket <= 180) : true;

      return matchesLocation && matchesPrice && matchesStage && matchesStagnant;
    });
  }, [data.properties, selectedLocation, maxPrice, projectStage, hideStagnant]);

  let totalPrice = 0;
  let totalSqm = 0;

  filteredData.forEach((p) => {
    totalPrice += p.price;
    totalSqm += p.sqm;
  });

  const avgTicketNum = filteredData.length > 0 ? totalPrice / filteredData.length : 0;
  const pricePerSqmNum = totalSqm > 0 ? totalPrice / totalSqm : 0;

  const formattedAvgTicket = avgTicketNum > 0 ? `$${(avgTicketNum / 1000000).toFixed(2)}M` : '$0';
  const formattedPricePerSqm = new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
    maximumFractionDigits: 0
  }).format(pricePerSqmNum);
  const formattedTotalMarketValue = totalPrice > 0 ? `$${(totalPrice / 1000000).toFixed(2)}M` : '$0';

  return (
    <div className="px-8 py-10 space-y-11 flex-1">
      {/* KPI Section */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-8 print:break-inside-avoid">
        <div className="bg-surface-container-lowest p-6 rounded-xl border-none shadow-none flex flex-col justify-center h-32">
          <span className="text-xs font-bold uppercase tracking-widest text-on-surface-variant/60">Average Ticket</span>
          <h2 className="text-4xl font-headline font-extrabold text-on-surface mt-2">{formattedAvgTicket}</h2>
        </div>

        <div className="bg-surface-container-lowest p-6 rounded-xl border-none shadow-none flex flex-col justify-center h-32">
          <span className="text-xs font-bold uppercase tracking-widest text-on-surface-variant/60">Price per m²</span>
          <h2 className="text-4xl font-headline font-extrabold text-on-surface mt-2">{formattedPricePerSqm}</h2>
        </div>

        <div className="bg-surface-container-lowest p-6 rounded-xl border-none shadow-none flex flex-col justify-center h-32">
          <span className="text-xs font-bold uppercase tracking-widest text-on-surface-variant/60">Total Market Value</span>
          <h2 className="text-4xl font-headline font-extrabold text-on-surface mt-2">{formattedTotalMarketValue}</h2>
        </div>
      </section>

      {/* Global Filters Bar */}
      <section className="bg-surface-container-lowest p-4 rounded-xl border border-stone-100 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-4 print:hidden">
        <div className="flex items-center gap-4 w-full sm:w-auto">
          <div className="flex items-center gap-2">
            <Filter size={16} className="text-stone-400" />
            <span className="text-xs font-bold uppercase tracking-wider text-stone-500">Etapa de Proyecto:</span>
          </div>
          <select 
            value={projectStage}
            onChange={(e) => setProjectStage(e.target.value)}
            className="bg-surface border border-stone-200 rounded-lg px-3 py-1.5 text-sm font-medium text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/50"
          >
            <option value="Todos">Todos</option>
            <option value="Preventa">Preventa</option>
            <option value="Nuevo">Nuevo</option>
            <option value="Usado">Usado</option>
          </select>
        </div>

        <div className="flex items-center gap-4 w-full sm:w-auto">
          <span className="text-xs font-bold uppercase tracking-wider text-stone-500">Zona:</span>
          <select
            value={selectedLocation}
            onChange={(e) => setSelectedLocation(e.target.value)}
            className="bg-surface border border-stone-200 rounded-lg px-3 py-1.5 text-sm font-medium text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/50"
          >
            {uniqueLocations.map(loc => (
              <option key={loc} value={loc}>{loc === 'All' ? 'Todas las zonas' : loc}</option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-4 w-full sm:w-auto">
          <span className="text-xs font-bold uppercase tracking-wider text-stone-500">Precio Máximo:</span>
          <select
            value={maxPrice}
            onChange={(e) => setMaxPrice(e.target.value)}
            className="bg-surface border border-stone-200 rounded-lg px-3 py-1.5 text-sm font-medium text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/50"
          >
            <option value="All">Sin Límite</option>
            <option value="3000000">Hasta $3M</option>
            <option value="5000000">Hasta $5M</option>
            <option value="7000000">Hasta $7M</option>
            <option value="10000000">Hasta $10M</option>
          </select>
        </div>

        <label className="flex items-center gap-3 cursor-pointer group w-full sm:w-auto">
          <span className="text-xs font-bold uppercase tracking-wider text-stone-500">Ocultar Estancado (&gt;180 días)</span>
          <div className="relative">
            <input 
              type="checkbox" 
              className="sr-only" 
              checked={hideStagnant}
              onChange={() => setHideStagnant(!hideStagnant)}
            />
            <div className={`block w-10 h-6 rounded-full transition-colors ${hideStagnant ? 'bg-[#00423c]' : 'bg-stone-300'}`}></div>
            <div className={`dot absolute left-1 top-1 bg-white w-4 h-4 rounded-full transition-transform ${hideStagnant ? 'transform translate-x-4' : ''}`}></div>
          </div>
        </label>
      </section>

      {/* Listings Data Table */}
      <section className="space-y-6 print:break-inside-avoid">
        <div className="flex justify-between items-end">
          <div>
            <h3 className="font-headline font-bold text-2xl text-on-surface">Recent Market Additions</h3>
            <p className="text-on-surface-variant text-sm font-medium mt-1">Refined analysis of verified multi-family units in Zona Norte.</p>
          </div>
          <button onClick={() => onNavigate('archive')} className="text-primary font-bold text-sm flex items-center gap-2 hover:opacity-70 transition-opacity">
            View Full Archive
            <ArrowRight size={16} />
          </button>
        </div>
        <div className="bg-surface-container-lowest rounded-xl overflow-hidden">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-surface-container-low">
                <th className="px-6 py-4 text-[10px] uppercase tracking-widest text-on-surface-variant font-black">Project</th>
                <th className="px-6 py-4 text-[10px] uppercase tracking-widest text-on-surface-variant font-black">Location</th>
                <th className="px-6 py-4 text-[10px] uppercase tracking-widest text-on-surface-variant font-black">Price</th>
                <th className="px-6 py-4 text-[10px] uppercase tracking-widest text-on-surface-variant font-black">m²</th>
                <th className="px-6 py-4 text-[10px] uppercase tracking-widest text-on-surface-variant font-black">Amenities</th>
                <th className="px-6 py-4 text-[10px] uppercase tracking-widest text-on-surface-variant font-black">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {filteredData.slice(0, 5).map((property) => (
                <tr key={property.id} className="hover:bg-surface-bright transition-colors">
                  <td className="px-6 py-5 font-headline font-bold text-on-surface">{property.project}</td>
                  <td className="px-6 py-5 text-sm font-medium text-stone-500">{property.location}</td>
                  <td className="px-6 py-5 font-headline font-extrabold text-primary">{formatPrice(property.price)}</td>
                  <td className="px-6 py-5 text-sm text-stone-600">{formatSqm(property.sqm)}</td>
                  <td className="px-6 py-5">
                    <div className="flex flex-wrap gap-1.5">
                      {property.amenities.map((amenity: string, idx: number) => (
                        <span key={idx} className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider bg-surface-variant text-on-surface-variant rounded-full whitespace-nowrap">
                          {amenity.replace(/_/g, ' ')}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="px-6 py-5">
                    <span className={`px-2 py-1 text-[10px] font-bold rounded uppercase ${statusColor(property.status)}`}>
                      {property.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="p-4 bg-surface-container-lowest border-t border-stone-100 flex justify-center">
            <button 
              onClick={() => onNavigate('inventory')}
              className="px-6 py-2.5 bg-stone-100 hover:bg-stone-200 text-stone-700 font-bold text-sm rounded-lg transition-colors flex items-center gap-2"
            >
              View Full Inventory
              <ArrowRight size={16} />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
