import React, { useState,useEffect } from 'react';
import { ArrowUp, ArrowDown } from 'lucide-react';



//  Define the allowed roles as a Union Type
type PlayerRole = 'Batsman' | 'Bowler';

//  Define the structure of the Player Stats
interface PlayerStat {
  name: string;
  role: string;
  head: string;
  weight: number;
  shoulder: string;
  stance: string;
}

//  Update the Analytics component props
interface AnalyticsProps {
  activeRole: PlayerRole;
}

// Growth is "up" unless it is negative (the API sends e.g. "14.07%" / "-24.60%", no "+").
const isNegativeGrowth = (growth?: string) => String(growth ?? '').trim().startsWith('-');

interface TrendPoint {
  match_id: string;
  date: string;
  runs?: number;
  wickets?: number;
}

// Performance graph of a player's last 5 matches (runs for batsmen, wickets for bowlers).
const PerformanceGraph: React.FC<{ trend?: TrendPoint[]; metric: 'runs' | 'wickets'; negative: boolean }> = ({ trend, metric, negative }) => {
  const points = [...(trend || [])]
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
    .slice(-5)
    .map((t) => ({ value: Number(t[metric] ?? 0), date: t.date }));

  // A graph needs at least 2 matches; a lone dot says nothing.
  if (points.length === 0) {
    return <span className="text-[11px] text-slate-400">No matches yet</span>;
  }
  if (points.length === 1) {
    return <span className="text-[11px] text-slate-400">Needs 2+ matches</span>;
  }

  const W = 100;
  const H = 30;
  const PAD = 4;
  const max = Math.max(...points.map((p) => p.value), 1);
  const x = (i: number) => (points.length === 1 ? W / 2 : PAD + (i * (W - PAD * 2)) / (points.length - 1));
  const y = (v: number) => H - PAD - (v / max) * (H - PAD * 2);
  const color = negative ? '#ef4444' : '#10b981';
  const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i)},${y(p.value)}`).join(' ');

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-full overflow-visible">
      {points.length > 1 && <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />}
      {points.map((p, i) => (
        <circle key={i} cx={x(i)} cy={y(p.value)} r="2.5" fill={color}>
          <title>{`${new Date(p.date).toLocaleDateString('en-GB')}: ${p.value} ${metric}`}</title>
        </circle>
      ))}
    </svg>
  );
};

//  Analytics Component
const Analytics: React.FC<AnalyticsProps> = ({ activeRole }) =>{
  

  // Sample data for both roles
  const batsmanStats = Array(8).fill({
    name: "Virat Kohli",
    role: "Batter",
    head: "Slightly Falling",
    weight: 48,
    shoulder: "Open",
    stance: "Wide"
  });

  const bowlerStats = Array(8).fill({
    name: "Jasprit Bumrah",
    role: "Bowler",
    head: "Stable",
    weight: 65,
    shoulder: "Closed",
    stance: "Narrow"
  });

  // Determine which data to show
  const stats = activeRole === 'Batsman' ? batsmanStats : bowlerStats;

  return (
    <div className="w-full">
      
      
      {/* Scroll container for Analytics Table */}
      <div className="max-h-[220px] overflow-y-auto overflow-x-auto scrollbar-hide">
        <table className="w-full text-left min-w-[800px] border-collapse">
          <thead className="sticky top-0 bg-white z-10">
            <tr className="text-[12px] text-slate-400 font-medium">
              <th className="pb-4 px-2">Players</th>
              <th className="pb-4">Head Position</th>
              <th className="pb-4">Weight Distribution</th>
              <th className="pb-4">Shoulder</th>
              <th className="pb-4 text-right pr-4">Stance</th>
            </tr>
          </thead>
          <tbody>
            {stats.map((s, i) => (
              <tr 
                key={i} 
                className={`transition-colors ${i % 2 === 0 ? 'bg-[#F8FAFC]' : 'bg-white'} hover:bg-slate-100/50`}
              >
                <td className="py-2 px-2 flex items-center gap-3">
                  <div className="w-9 h-9 rounded-full bg-blue-100 flex-shrink-0 overflow-hidden">
                    <img src={`https://api.dicebear.com/7.x/avataaars/svg?seed=${s.name}${i}`} alt="avatar" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-slate-900">{s.name}</p>
                    <p className="text-[11px] text-slate-400">{s.role}</p>
                  </div>
                </td>
                <td className="text-sm font-medium text-slate-700">{s.head}</td>
                <td className="py-4">
                  <div className="flex items-center gap-4">
                    {/* Progress Bar Track */}
                    <div className="relative w-40 h-2 bg-slate-100 rounded-full">
                      {/* Active Progress Fill */}
                      <div 
                        className="absolute left-0 top-0 h-full bg-[#9481FF] rounded-full" 
                        style={{ width: `${s.weight}%` }}
                      ></div>
                      
                      {/* Slider Thumb with Left & Right Arrows */}
                      <div 
                        className="absolute top-1/2 -translate-y-1/2 bg-[#9481FF] text-white rounded-full w-6 h-6 shadow-[0_0_10px_rgba(148,129,255,0.4)] flex items-center justify-center cursor-pointer border-2 border-white" 
                        style={{ left: `calc(${s.weight}% - 12px)` }}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M9 17l-5-5 5-5" />
                          <path d="M15 17l5-5-5-5" />
                        </svg>
                      </div>
                    </div>
                    {/* Percentage Text */}
                    <span className="text-sm font-bold text-[#6366F1]">{s.weight}%</span>
                  </div>
                </td>
                <td className="text-sm font-medium text-slate-400">{s.shoulder}</td>
                <td className="text-sm font-medium text-slate-400 text-right pr-4">{s.stance}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};


export default function DashboardStats() {
  const [activeTab, setActiveTab] = useState('Player Stats');
  const [activeRole, setActiveRole] = useState<PlayerRole>('Batsman');
  const [loadError, setLoadError] = useState('');
  const [statsData, setStatsData] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  // Analytics tab is hidden for now.
  // const tabs = ['Player Stats', 'Analytics'];
  const tabs = ['Player Stats'];

  // Fetch data using native fetch
  useEffect(() => {
    if (activeTab === 'Player Stats') {
      const fetchData = async () => {
        setLoading(true);
        try {
          const response = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/statistics/leaders`, { credentials: 'include',
  method: 'GET', // or your required method
  headers: {

    "Content-Type": "application/json" // Include if your API requires it
  }
});
          if (!response.ok) {
            setLoadError(response.status >= 500
              ? 'Player statistics are temporarily unavailable. Please try again in a moment.'
              : 'We could not load player statistics. Please refresh the page.');
            setStatsData([]);
            return;
          }
          setLoadError('');
          const data = await response.json();
          // Merge run scorers and wicket takers into one list
          const combined = [
            ...(data.top_run_scorers || []),
            ...(data.top_wicket_takers || [])
          ];
          setStatsData(combined);
        } catch (error) {
          console.error("Failed to fetch stats:", error);
          setLoadError('Could not reach the server. Please check your internet connection and try again.');
        } finally {
          setLoading(false);
        }
      };
      fetchData();
    }
  }, [activeTab]);

  // Filter logic
  const filteredPlayers = statsData.filter(p => 
    activeRole === 'Batsman' ? p.player_type === 'batsman' : p.player_type === 'bowler'
  );

  return (
    <div className="bg-white p-4 md:p-3 rounded-[24px] border border-slate-100 shadow-sm flex-grow w-full overflow-hidden">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-4">
        <div className="flex gap-1 md:gap-2 bg-gray-100 p-1.5 rounded-2xl w-full sm:w-auto">
          {tabs.map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`text-xs md:text-sm font-bold px-4 py-2.5 rounded-xl transition-all ${
                activeTab === tab ? 'bg-white text-slate-700 shadow-sm' : 'text-slate-400 hover:text-slate-600'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        {/* Unified Role Toggle for both tabs */}
        <div className="flex bg-slate-50 p-1 rounded-xl border border-slate-100 w-full sm:w-auto">
          <button 
            onClick={() => setActiveRole('Batsman')}
            className={`flex-1 sm:flex-none px-5 py-1.5 text-sm font-medium transition-all rounded-lg ${activeRole === 'Batsman' ? 'bg-white shadow-sm text-slate-700 border border-slate-100' : 'text-slate-400'}`}
          >Batsman</button>
          <button 
            onClick={() => setActiveRole('Bowler')}
            className={`flex-1 sm:flex-none px-5 py-1.5 text-sm font-medium transition-all rounded-lg ${activeRole === 'Bowler' ? 'bg-white shadow-sm text-slate-700 border border-slate-100' : 'text-slate-400'}`}
          >Bowler</button>
        </div>
      </div>

      <div className="mt-1">
        {activeTab === 'Player Stats' && (
          <div className="w-full overflow-x-auto scrollbar-hide max-h-[250px] overflow-y-auto">
            {loading ? <p className="text-center p-4 text-sm text-slate-400">Loading...</p> : loadError ? <p className="text-center p-4 text-sm text-red-600">{loadError}</p> : (
              <table className="w-full text-left border-collapse min-w-[600px]">
                <thead className="sticky top-0 bg-white z-10 ">
                  <tr className="text-[11px]  uppercase tracking-wider font-bold text-black">
                    <th className="pb-3 px-4 font-bold">Players</th>
                    <th className="pb-3 font-bold text-center">{activeRole === 'Batsman' ? 'Runs' : 'Wickets'}</th>
                    <th className="pb-3 font-bold text-center">Performance</th>
                    <th className="pb-3 font-bold text-center">Growth</th>
                    <th className="pb-3 font-bold text-center">{activeRole === 'Batsman' ? 'Strike Rate' : 'Economy'}</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPlayers.map((p, i) => (
                    <tr key={i} className="hover:bg-slate-50 border-b border-slate-50">
                      <td className="py-2 px-4 flex items-center gap-3">
                        
                        <div>
                          <p className="text-xs font-bold text-slate-900">{p.player_name}</p>
                          <p className="text-[12px] text-slate-500">{activeRole}</p>
                        </div>
                      </td>
                      <td className="py-4 text-xs font-bold text-gray-700 text-center">{activeRole === 'Batsman' ? p.total_runs : p.total_wickets}</td>
                      <td className="py-4">
                        <div className="w-24 h-7 mx-auto">
                          <PerformanceGraph
                            trend={p.performance_trend}
                            metric={activeRole === 'Batsman' ? 'runs' : 'wickets'}
                            negative={isNegativeGrowth(p.growth)}
                          />
                        </div>
                      </td>
                      {/* Growth compares against earlier matches, so it is meaningless with fewer than 2 */}
                      {(() => {
                        const hasHistory = (p.performance_trend?.length ?? 0) >= 2 && p.growth != null;
                        return (
                          <td title={hasHistory ? undefined : 'Not enough match history to show growth'} className={`py-4 text-xs font-bold text-center ${!hasHistory ? 'text-slate-400' : isNegativeGrowth(p.growth) ? 'text-red-500' : 'text-green-500'}`}>
                            {hasHistory ? (
                              <span className="inline-flex items-center justify-center gap-1">
                                {isNegativeGrowth(p.growth) ? <ArrowDown className="w-3.5 h-3.5" /> : <ArrowUp className="w-3.5 h-3.5" />}
                                {String(p.growth).trim().replace(/^-/, '')}
                              </span>
                            ) : '—'}
                          </td>
                        );
                      })()}
                      <td className="py-4 text-sm font-bold text-slate-400 text-center">
                        {activeRole === 'Batsman' ? p.strike_rate : p.economy}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
        
        {/* {activeTab === 'Analytics' && <Analytics activeRole={activeRole} />} */}
      </div>
    </div>
  );
}
