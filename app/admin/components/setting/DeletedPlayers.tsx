"use client";

import React, { useEffect, useMemo, useState } from 'react';
import { Search, RotateCcw, Loader2 } from 'lucide-react';
import StatusModal from '@/app/components/auth/StatusModal';
import { apiErrorMessage } from '@/app/utils/apiError';

interface DeletedPlayer {
  id: string;
  firstName?: string;
  lastName?: string;
  name?: string;
  email?: string;
  homeDistrict?: { name: string } | null;
  homeClub?: { name: string } | null;
  registrations?: { district?: { name: string } | null; club?: { name: string } | null }[];
}

const PAGE_SIZE = 10;

const fullName = (p: DeletedPlayer) =>
  `${p.firstName || ''} ${p.lastName || ''}`.trim() || p.name || '—';

export const DeletedPlayersPage: React.FC = () => {
  const [players, setPlayers] = useState<DeletedPlayer[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearchRaw] = useState('');
  const [page, setPage] = useState(1);
  const setSearch = (v: string) => { setSearchRaw(v); setPage(1); };
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [popup, setPopup] = useState<{ type: 'success' | 'error'; title: string; message: string } | null>(null);

  const fetchDeleted = async () => {
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/kca/players/deleted`, {
        credentials: 'include',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const list = Array.isArray(data) ? data : data?.data || data?.items || data?.players || [];
      setPlayers(Array.isArray(list) ? list : []);
    } catch (error) {
      console.error('Failed to load deleted players:', error);
      setPopup({ type: 'error', title: 'Could not load deleted players', message: 'Please check your internet connection and try again.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDeleted();
  }, []);

  // POST /kca/players/:id/restore
  const handleRestore = async (player: DeletedPlayer) => {
    setRestoringId(player.id);
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/kca/players/${player.id}/restore`, {
        method: 'POST',
        credentials: 'include',
      });
      if (res.ok) {
        setPlayers((prev) => prev.filter((p) => p.id !== player.id));
        setPopup({ type: 'success', title: 'Player Restored', message: `${fullName(player)} is back in the Players list.` });
      } else {
        const message = await apiErrorMessage(res, 'Could not restore the player. Please try again.');
        setPopup({ type: 'error', title: 'Could not restore player', message });
      }
    } catch (error) {
      console.error('Restore failed:', error);
      setPopup({ type: 'error', title: 'Could not restore player', message: 'Could not reach the server. Please check your internet connection and try again.' });
    } finally {
      setRestoringId(null);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return players;
    return players.filter((p) => fullName(p).toLowerCase().includes(q) || (p.email || '').toLowerCase().includes(q));
  }, [players, search]);

  // Pagination appears only once there are more than PAGE_SIZE players to show.
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageItems = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  return (
    <>
      <div className="flex-1 max-w-7xl mx-auto bg-white border border-gray-100 rounded-2xl p-8 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-6">
          <div>
            <h1 className="text-xl font-bold text-gray-900">Deleted Players</h1>
            <p className="text-gray-400 text-xs mt-1 font-medium">Restore a player to return them to the Players list.</p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 w-4 h-4" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search deleted players"
              className="w-full pl-9 pr-4 py-2 bg-[#FAFBFF] border border-gray-100 rounded-xl text-sm outline-none focus:border-[#4B70C3] text-gray-700"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#FAFBFF]">
                <th className="py-4 px-6 text-[13px] font-bold text-gray-700 uppercase tracking-wider">Player</th>
                <th className="py-4 px-6 text-[13px] font-bold text-gray-700 uppercase tracking-wider">Home District</th>
                <th className="py-4 px-6 text-[13px] font-bold text-gray-700 uppercase tracking-wider">Club</th>
                <th className="py-4 px-6 text-[13px] font-bold text-gray-700 uppercase tracking-wider text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {loading ? (
                <tr>
                  <td colSpan={4} className="py-10 text-center text-sm text-gray-400">Loading...</td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-10 text-center text-sm text-gray-500">
                    {search.trim() ? `No deleted players found for “${search.trim()}”.` : 'No deleted players.'}
                  </td>
                </tr>
              ) : (
                pageItems.map((p) => {
                  const reg = p.registrations?.[0];
                  return (
                    <tr key={p.id} className="hover:bg-gray-50/50 transition-colors">
                      <td className="py-4 px-6">
                        <div className="font-bold text-sm text-blue-600">{fullName(p)}</div>
                        <div className="text-sm text-gray-500">{p.email || '—'}</div>
                      </td>
                      <td className="py-4 px-6 text-sm font-medium text-gray-700">{p.homeDistrict?.name || reg?.district?.name || '—'}</td>
                      <td className="py-4 px-6 text-sm font-medium text-gray-700">{p.homeClub?.name || reg?.club?.name || '—'}</td>
                      <td className="py-4 px-6 text-right">
                        <button
                          onClick={() => handleRestore(p)}
                          disabled={restoringId === p.id}
                          className="inline-flex items-center gap-2 px-4 h-9 bg-white border border-gray-200 hover:bg-gray-50 text-gray-900 rounded-lg text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                        >
                          {restoringId === p.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />}
                          Restore
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {filtered.length > PAGE_SIZE && (
          <div className="flex items-center justify-center gap-2 pt-6">
            <button
              disabled={currentPage <= 1}
              onClick={() => setPage(currentPage - 1)}
              className="px-3.5 py-2 rounded-lg border border-gray-200 bg-white text-xs font-semibold text-gray-600 hover:bg-gray-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              ‹ Back
            </button>
            {Array.from({ length: totalPages }, (_, i) => i + 1).map((num) => (
              <button
                key={num}
                onClick={() => setPage(num)}
                className={`w-9 h-9 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center cursor-pointer ${
                  currentPage === num ? 'bg-black text-white shadow-sm' : 'border border-gray-200 bg-white text-gray-600 hover:bg-gray-50'
                }`}
              >
                {num}
              </button>
            ))}
            <button
              disabled={currentPage >= totalPages}
              onClick={() => setPage(currentPage + 1)}
              className="px-3.5 py-2 rounded-lg border border-gray-200 bg-white text-xs font-semibold text-gray-600 hover:bg-gray-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              Next ›
            </button>
          </div>
        )}
      </div>

      <StatusModal
        isOpen={!!popup}
        onClose={() => setPopup(null)}
        type={popup?.type || 'success'}
        title={popup?.title || ''}
        message={popup?.message || ''}
      />
    </>
  );
};
