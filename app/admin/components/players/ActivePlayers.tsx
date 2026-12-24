"use client"
import React, { useState, useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Users, Shield, RefreshCw, UserPlus, Search, Edit3, Trash2, ArrowLeftRight } from 'lucide-react'
import StatusModal from '@/app/components/auth/StatusModal'
import PhoneInput, { parsePhoneNumber, isValidPhoneNumber } from 'react-phone-number-input'
import 'react-phone-number-input/style.css'
import CountrySelect from '../setting/CountrySelect'

type ActiveModal = "season" | "guest" | "transfer" | "register" | "edit" | null;
import { createLogger } from '@/app/utils/logger';
import { personNameError, normalizePersonName } from '@/app/utils/personName';
import { apiErrorMessage } from '@/app/utils/apiError';
import { usePermissions } from '../../hooks/usePermissions';
import { PERM } from '../../access/accessMap';

const log = createLogger('Players');

// Registration can be slow under load: show a "still working" hint after this long,
// and stop waiting after the timeout.
const REGISTER_SLOW_MS = 8_000;
const REGISTER_TIMEOUT_MS = 60_000;

interface Player {
  id: string;
  firstName?: string;
  lastName?: string;
  name?: string;
  email?: string;
  phone?: string;
  country?: string;
  batting_hand?: string;
  bowling_type?: string;
  role?: string;
  homeDistrict?: { id: string; name: string } | null;
  homeClub?: { id: string; name: string } | null;
  registrations?: {
    type: string;
    status?: string;
    district?: { name: string } | null;
    club?: { name: string } | null;
    season?: { id: string; name?: string; isActive?: boolean } | null;
  }[];
}

interface Season {
  id: string;
  name?: string;
  year?: number;
  isActive?: boolean;
}

interface Club {
  id: string;
  name: string;
}

interface District {
  id: string;
  name: string;
  clubs?: Club[];
}

interface DashboardStats {
  totalPlayers: number;
  primary: number;
  renewal: number;
  guest: number;
}

interface SuccessInfo {
  title: string;
  message: string;
}

const PLAYERS_PAGE_SIZE = 7;
const MIN_PLAYER_AGE = 10;

// Latest allowed date of birth ("YYYY-MM-DD", local): a player must be at least MIN_PLAYER_AGE years old today.
const latestAllowedDob = () => {
  const d = new Date();
  d.setFullYear(d.getFullYear() - MIN_PLAYER_AGE);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const MAX_PAGE_BUTTONS = 5;

const initialRegisterForm = {
  firstName: '',
  lastName: '',
  email: '',
  dob: '',
  mobile: '',
  seasonId: '',
  homeDistrictId: '',
  homeClubId: '',
  country: '',
  batting_hand: '',
  bowling_type: '',
  role: '',
};

const initialEditForm = {
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  country: '',
  batting_hand: '',
  bowling_type: '',
  role: '',
};

// Helper function to sanitize phone numbers into valid E.164 format for react-phone-number-input
const sanitizeToE164 = (phone: string | undefined) => {
  if (!phone) return '';
  const trimmed = phone.trim();
  try {
    const parsed = parsePhoneNumber(trimmed);
    if (parsed && parsed.number) {
      return parsed.number;
    }
  } catch {
    // ignore parsing errors and fallback below
  }
  const cleaned = (trimmed.startsWith('+') ? '+' : '') + trimmed.replace(/\D/g, '');
  return cleaned;
};


const playerDisplayName = (p: Player) =>
  p.firstName ? `${p.firstName} ${p.lastName || ''}`.trim() : (p.name || p.email || 'This player');

const ActivePlayers = () => {
  const { can } = usePermissions();
  const router = useRouter();
  const searchParams = useSearchParams();
  const editPlayerIdFromUrl = searchParams.get('edit');
  const [currentPage, setCurrentPage] = useState(1);
  // Real page count when the API reports one; otherwise inferred from whether this page came back full.
  const [totalPagesFromApi, setTotalPagesFromApi] = useState<number | null>(null);
  const [lastPageSize, setLastPageSize] = useState(0);
  const [searchQuery, setSearchQueryRaw] = useState('');
  const setSearchQuery = (value: string) => {
    setSearchQueryRaw(value);
    setCurrentPage(1);
  };
  const [activeModal, setActiveModal] = useState<ActiveModal>(null);
  // "Manage" dropdown (fixed-position so the table's scroll container can't clip it).
  const [manageMenu, setManageMenu] = useState<{ player: Player; top: number; right: number } | null>(null);
  // Player waiting for the delete confirmation.
  const [deleteTarget, setDeleteTarget] = useState<Player | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!manageMenu) return;
    const close = () => setManageMenu(null);
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [manageMenu]);

  // API Data States
  const [playersData, setPlayersData] = useState<Player[]>([]);
  const [allPlayers, setAllPlayers] = useState<Player[]>([]);
  const [activeSeasons, setActiveSeasons] = useState<Season[]>([]);
  const [districts, setDistricts] = useState<District[]>([]);
  const [clubs, setClubs] = useState<Club[]>([]);
  const [loading, setLoading] = useState(false);
  const [dashboardStats, setDashboardStats] = useState<DashboardStats>({ totalPlayers: 0, primary: 0, renewal: 0, guest: 0 });
  const [successInfo, setSuccessInfo] = useState<SuccessInfo | null>(null);
  // Friendly error popup shown to the admin whenever an action fails.
  const [errorInfo, setErrorInfo] = useState<SuccessInfo | null>(null);
  // Inline "required" messages for the Renewal / Guest / Transfer popups.
  const [actionErrors, setActionErrors] = useState<Record<string, string>>({});
  const [registerClubsLoading, setRegisterClubsLoading] = useState(false);
  const [playersLoaded, setPlayersLoaded] = useState(false);

  // Form States for Modals
  const [selectedPlayer, setSelectedPlayer] = useState<Player | null>(null);
  const [selectedSeason, setSelectedSeason] = useState<string>("");
  const [selectedClub, setSelectedClub] = useState<string>("");
  const [guestDistrict, setGuestDistrict] = useState<string>("");
  const [transferReason, setTransferReason] = useState<string>("");

  // Register Player form state
  const [registerForm, setRegisterForm] = useState(initialRegisterForm);
  const [registerErrors, setRegisterErrors] = useState<Record<string, string>>({});
  const [registerSubmitting, setRegisterSubmitting] = useState(false);
  // True once a registration request has been running for a while (see handleRegisterSubmit).
  const [registerSlow, setRegisterSlow] = useState(false);

  // Edit Player form state
  const [editForm, setEditForm] = useState(initialEditForm);
  const [editErrors, setEditErrors] = useState<Record<string, string>>({});
  const [editSubmitting, setEditSubmitting] = useState(false);

  // Dropdown UI toggles
  const [playerDropdownOpen, setPlayerDropdownOpen] = useState(false);
  const [seasonDropdownOpen, setSeasonDropdownOpen] = useState(false);
  const [clubDropdownOpen, setClubDropdownOpen] = useState(false);
  const [districtDropdownOpen, setDistrictDropdownOpen] = useState(false);
  const [registerDistrictDropdownOpen, setRegisterDistrictDropdownOpen] = useState(false);
  const [registerClubDropdownOpen, setRegisterClubDropdownOpen] = useState(false);
  const [registerSeasonDropdownOpen, setRegisterSeasonDropdownOpen] = useState(false);
  const [registerClubs, setRegisterClubs] = useState<Club[]>([]);

  // Dropdowns for Edit Modal
  const [editBattingHandDropdownOpen, setEditBattingHandDropdownOpen] = useState(false);
  const [editBowlingTypeDropdownOpen, setEditBowlingTypeDropdownOpen] = useState(false);

  // Dropdowns for Register Modal additional fields
  const [registerBattingHandDropdownOpen, setRegisterBattingHandDropdownOpen] = useState(false);
  const [registerBowlingTypeDropdownOpen, setRegisterBowlingTypeDropdownOpen] = useState(false);
  const [registerRoleDropdownOpen, setRegisterRoleDropdownOpen] = useState(false);
  const [editRoleDropdownOpen, setEditRoleDropdownOpen] = useState(false);

  const battingHandOptions = ["Right Handed", "Left Handed"];

  // Mirrors the backend's TeamPlayerRole enum.
  const roleOptions = [
    "Batter",
    "Bowler",
    "Batting All Rounder",
    "Bowling All Rounder",
    "All Rounder",
    "WK-Batter",
  ];
  
  const paceOptions = [
    "Right Arm Fast",
    "Right Arm Medium Fast",
    "Left Arm Fast",
    "Left Arm Medium Fast"
  ];

  const spinOptions = [
    "Right Arm Off Spin",
    "Right Arm Leg Spin",
    "Left Arm Orthodox Spin",
    "Left Arm Wrist Spin (Chinaman)"
  ];

  const bowlingTypeOptions = [...paceOptions, ...spinOptions];

  // Fetch players and seasons on mount
  useEffect(() => {
    fetchAllPlayersForModal();
    fetchSeasons();
    fetchDistricts();
    fetchClubs();
  }, [currentPage]);

  // Debounced so it doesn't fire on every keystroke, and re-runs whenever the
  // page or the search text changes.
  useEffect(() => {
    const handle = setTimeout(() => {
      fetchPlayers();
    }, 300);
    return () => clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPage, searchQuery]);

  // The server only matches first OR last name, so full-name searches ("Arjun Gowda", "gowda arjun",
  // "arj gow") are matched here: every typed word must appear somewhere in the player's name.
  const searchWords = searchQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const clientSearch = searchWords.length > 0 && allPlayers.length > 0;
  const searchMatches = clientSearch
    ? allPlayers.filter((p) => {
        const hay = `${p.firstName || ''} ${p.lastName || ''} ${p.name || ''}`.toLowerCase();
        return searchWords.every((w) => hay.includes(w));
      })
    : [];
  const visiblePlayers = clientSearch
    ? searchMatches.slice((currentPage - 1) * PLAYERS_PAGE_SIZE, currentPage * PLAYERS_PAGE_SIZE)
    : playersData;

  const openEdit = (player: Player) => {
    setSelectedPlayer(player);
    setEditErrors({});
    setEditForm({
      firstName: player.firstName || '',
      lastName: player.lastName || '',
      email: player.email || '',
      phone: sanitizeToE164(player.phone),
      country: player.country || '',
      batting_hand: player.batting_hand || '',
      bowling_type: player.bowling_type || '',
      role: player.role || '',
    });
    setActiveModal('edit');
  };

  // Arriving from a player's profile page with ?edit=<id> opens that player's edit form.
  useEffect(() => {
    if (!editPlayerIdFromUrl || activeModal) return;
    const target = allPlayers.find((p) => p.id === editPlayerIdFromUrl);
    if (target) {
      openEdit(target);
      router.replace('/admin/players');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editPlayerIdFromUrl, allPlayers]);

  const fetchPlayers = async () => {
    try {
      const params = new URLSearchParams({ page: String(currentPage), limit: String(PLAYERS_PAGE_SIZE) });
      if (searchQuery.trim()) params.set('search', searchQuery.trim());
      const res = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/kca/players?${params.toString()}`,
      {
        credentials: 'include', headers: {

        }
      });
      const data = await res.json();
      const resolvedList = data?.data || data?.items || data;
      if (Array.isArray(resolvedList)) {
        setPlayersData(resolvedList);
        setLastPageSize(resolvedList.length);
        const reported = Number(
          data?.pagination?.pages ?? data?.pagination?.totalPages ?? data?.totalPages ?? data?.meta?.totalPages
        );
        const total = Number(data?.pagination?.total ?? data?.total ?? data?.meta?.total);
        setTotalPagesFromApi(
          reported > 0 ? reported : total > 0 ? Math.ceil(total / PLAYERS_PAGE_SIZE) : null
        );
      }
    } catch (error) {
      console.error("Failed to fetch players", error);
      setErrorInfo({ title: 'Could not load players', message: 'We could not load the players list. Please check your internet connection and refresh the page.' });
    } finally {
      setPlayersLoaded(true);
    }
  };

  // Only real pages are shown, at most MAX_PAGE_BUTTONS at a time (a window around the current page).
  const totalPages = Math.max(
    1,
    clientSearch ? Math.ceil(searchMatches.length / PLAYERS_PAGE_SIZE) : totalPagesFromApi ?? (lastPageSize >= PLAYERS_PAGE_SIZE ? currentPage + 1 : currentPage)
  );
  const windowStart = Math.max(1, Math.min(currentPage - Math.floor(MAX_PAGE_BUTTONS / 2), totalPages - MAX_PAGE_BUTTONS + 1));
  const pageNumbers = Array.from(
    { length: Math.min(MAX_PAGE_BUTTONS, totalPages) },
    (_, i) => windowStart + i
  );

  const fetchAllPlayersForModal = async () => {
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/kca/players?limit=1000`,
      {
        credentials: 'include', headers: {

        }
      });
      const data = await res.json();
      const resolvedList = data?.data || data?.items || data;
      if (Array.isArray(resolvedList)) {
        setAllPlayers(resolvedList);
      }
    } catch (error) {
      console.error("Failed to fetch all players", error);
    }
  };

  const fetchSeasons = async () => {
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/kca/seasons`, {
        credentials: 'include', headers: {}
      });
      const data = await res.json();
      const resolvedList = data?.data || data;
      if (Array.isArray(resolvedList)) {
        const filteredActive = resolvedList.filter((s: Season) => s.isActive);
        setActiveSeasons(filteredActive);
        if (filteredActive.length > 0) {
          setSelectedSeason(filteredActive[0].id);
          setRegisterForm((prev) => ({ ...prev, seasonId: filteredActive[0].id }));
          fetchDashboardStats(filteredActive[0].id);
        }
      }
    } catch (error) {
      console.error("Failed to fetch seasons", error);
    }
  };

  // Dashboard stats — total/local/renewal/guest counts for the active season.
  const fetchDashboardStats = async (seasonId: string) => {
    if (!seasonId) return;
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/kca/dashboard/${seasonId}`, {
        credentials: 'include', headers: {}
      });
      if (res.ok) {
        const data = await res.json();
        setDashboardStats({
          totalPlayers: data?.totalPlayers ?? 0,
          primary: data?.seasonRegistrations?.primary ?? 0,
          renewal: data?.seasonRegistrations?.renewal ?? 0,
          guest: data?.seasonRegistrations?.guest ?? 0,
        });
      }
    } catch (error) {
      console.error("Failed to fetch dashboard stats", error);
    }
  };

  const refreshAfterAction = () => {
    fetchPlayers();
    fetchAllPlayersForModal();
    if (activeSeasons[0]?.id) fetchDashboardStats(activeSeasons[0].id);
  };

  const fetchDistricts = async () => {
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/kca/districts`, {
        credentials: 'include', headers: {}
      });
      const data = await res.json();
      const resolvedList = data?.data || data;
      if (Array.isArray(resolvedList)) setDistricts(resolvedList);
    } catch (error) {
      console.error("Failed to fetch districts", error);
    }
  };

  const fetchClubs = async (districtId?: string) => {
    try {
      const url = districtId
        ? `${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/kca/clubs?districtId=${districtId}`
        : `${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/kca/clubs`;
      const res = await fetch(url, {
        credentials: 'include', headers: {}
      });
      const data = await res.json();
      const resolvedList = data?.data || data;
      if (Array.isArray(resolvedList)) setClubs(resolvedList);
    } catch (error) {
      console.error("Failed to fetch clubs", error);
    }
  };

  const fetchRegisterClubs = async (districtId: string) => {
    setRegisterClubsLoading(true);
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/kca/clubs?districtId=${districtId}`, {
        credentials: 'include', headers: {}
      });
      const data = await res.json();
      const resolvedList = data?.data || data;
      setRegisterClubs(Array.isArray(resolvedList) ? resolvedList : []);
    } catch (error) {
      console.error("Failed to fetch clubs for registration", error);
      setRegisterClubs([]);
    } finally {
      setRegisterClubsLoading(false);
    }
  };

  // An inline error disappears as soon as its field gets a value.
  useEffect(() => {
    setActionErrors((prev) => {
      if (Object.keys(prev).length === 0) return prev;
      const next = { ...prev };
      if (selectedPlayer) delete next.player;
      if (selectedSeason) delete next.season;
      if (selectedClub) delete next.club;
      if (guestDistrict) delete next.district;
      return Object.keys(next).length === Object.keys(prev).length ? prev : next;
    });
  }, [selectedPlayer, selectedSeason, selectedClub, guestDistrict]);

  // Only one dropdown may be open at a time.
  const closeAllDropdowns = () => {
    setPlayerDropdownOpen(false); setSeasonDropdownOpen(false); setClubDropdownOpen(false); setDistrictDropdownOpen(false);
    setRegisterDistrictDropdownOpen(false); setRegisterClubDropdownOpen(false); setRegisterSeasonDropdownOpen(false);
    setEditBattingHandDropdownOpen(false); setEditBowlingTypeDropdownOpen(false);
    setRegisterBattingHandDropdownOpen(false); setRegisterBowlingTypeDropdownOpen(false);
    setRegisterRoleDropdownOpen(false); setEditRoleDropdownOpen(false);
  };

  // Esc closes the open popup (unless a request is in flight).
  useEffect(() => {
    if (!activeModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || registerSubmitting || editSubmitting || loading) return;
      if (playerDropdownOpen || seasonDropdownOpen || clubDropdownOpen || districtDropdownOpen || registerDistrictDropdownOpen || registerClubDropdownOpen || registerSeasonDropdownOpen || editBattingHandDropdownOpen || editBowlingTypeDropdownOpen || registerBattingHandDropdownOpen || registerBowlingTypeDropdownOpen || registerRoleDropdownOpen || editRoleDropdownOpen) {
        closeAllDropdowns(); // first Esc just folds an open list
        return;
      }
      closeModal();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  });

  const closeModal = () => {
    setActiveModal(null);
    setSelectedPlayer(null);
    if (activeSeasons.length > 0) {
      setSelectedSeason(activeSeasons[0].id);
    } else {
      setSelectedSeason("");
    }
    setSelectedClub("");
    setGuestDistrict("");
    setTransferReason("");
    setPlayerDropdownOpen(false);
    setSeasonDropdownOpen(false);
    setClubDropdownOpen(false);
    setDistrictDropdownOpen(false);
    setRegisterForm({ ...initialRegisterForm, seasonId: activeSeasons[0]?.id || '' });
    setRegisterErrors({});
    setActionErrors({});
    setRegisterClubs([]);
    setRegisterDistrictDropdownOpen(false);
    setRegisterClubDropdownOpen(false);
    setRegisterSeasonDropdownOpen(false);
    setEditForm(initialEditForm);
    setEditErrors({});
    setEditBattingHandDropdownOpen(false);
    setEditBowlingTypeDropdownOpen(false);
    setRegisterBattingHandDropdownOpen(false);
    setRegisterBowlingTypeDropdownOpen(false);
  };

  const handleSeasonRenewalSubmit = async () => {
    log.info('renewal submit started', { playerId: selectedPlayer?.id, seasonId: selectedSeason, clubId: selectedClub });
    if (loading) return;
    {
      const errs: Record<string, string> = {};
      if (!selectedPlayer) errs.player = 'Please select a player';
      if (!selectedSeason) errs.season = 'Please select a season';
      if (!selectedClub) errs.club = 'Please select the club the player will play for';
      if (Object.keys(errs).length) {
        setActionErrors(errs);
        return;
      }
    }
    if (!selectedPlayer) return;
    const seasonName = activeSeasons.find((s) => s.id === selectedSeason)?.name || 'this season';
    const alreadyActive = selectedPlayer.registrations?.some(
      (r) => r.season?.id === selectedSeason && r.status !== 'CANCELLED' && r.status !== 'REJECTED'
    );
    if (alreadyActive) {
      setErrorInfo({
        title: 'Already active this season',
        message: `${playerDisplayName(selectedPlayer)} is already registered for ${seasonName}, so they cannot be renewed again for the same season.`,
      });
      return;
    }
    try {
      setLoading(true);
      const res = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/kca/register/renewal`, {
        method: 'POST',
        credentials: 'include', headers: {
          'Content-Type': 'application/json',

        },
        body: JSON.stringify({
          playerId: selectedPlayer.id,
          seasonId: selectedSeason,
          clubId: selectedClub,
        }),
      });
      log.info('renewal response', { status: res.status, ok: res.ok });
      if (res.ok) {
        closeModal();
        refreshAfterAction();
        setSuccessInfo({ title: 'Season Renewed', message: "Player's Season Has been Renewed Successfully" });
      } else {
        const message = await apiErrorMessage(res, 'The renewal could not be completed. Please try again.');
        log.error('renewal failed', { status: res.status, message });
        setErrorInfo({ title: res.status === 409 ? 'Already renewed' : 'Renewal failed', message });
      }
    } catch (error) {
      log.error('renewal network/unexpected error', error);
      setErrorInfo({ title: 'Renewal failed', message: await apiErrorMessage(null, '') });
    } finally {
      setLoading(false);
    }
  };

  const handleGuestPlayerSubmit = async () => {
    log.info('guest registration submit started', { playerId: selectedPlayer?.id, seasonId: selectedSeason, clubId: selectedClub, districtId: guestDistrict });
    {
      const errs: Record<string, string> = {};
      if (!selectedPlayer) errs.player = 'Please select a player';
      if (!selectedSeason) errs.season = 'Please select a season';
      if (!guestDistrict) errs.district = 'Please select the guest district';
      if (!selectedClub) errs.club = guestDistrict ? 'Please select the guest club' : 'Select a district first, then a club';
      if (Object.keys(errs).length) {
        log.warn('guest registration blocked: missing required selection', errs);
        setActionErrors(errs);
        return;
      }
    }
    if (!selectedPlayer) return;
    try {
      setLoading(true);
      const res = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/kca/register/guest`, {
        method: 'POST',
        credentials: 'include', headers: {
          'Content-Type': 'application/json',

        },
        body: JSON.stringify({
          playerId: selectedPlayer.id,
          guestDistrictId: guestDistrict,
          guestClubId: selectedClub,
          seasonId: selectedSeason,
        }),
      });
      log.info('guest registration response', { status: res.status, ok: res.ok });
      if (res.ok) {
        closeModal();
        refreshAfterAction();
        setSuccessInfo({ title: 'Guest Player Added', message: 'Player Has been Registered as a Guest Player' });
      } else {
        const message = await apiErrorMessage(res, 'The guest registration could not be completed. Please try again.');
        log.error('guest registration failed', { status: res.status, message });
        setErrorInfo({ title: 'Guest registration failed', message });
      }
    } catch (error) {
      log.error('guest registration network/unexpected error', error);
      setErrorInfo({ title: 'Guest registration failed', message: await apiErrorMessage(null, '') });
    } finally {
      setLoading(false);
    }
  };

  const handleTransferSubmit = async () => {
    log.info('transfer submit started', { playerId: selectedPlayer?.id, toClubId: selectedClub, seasonId: selectedSeason });
    {
      const errs: Record<string, string> = {};
      if (!selectedPlayer) errs.player = 'Please select the player to transfer';
      if (!selectedClub) errs.club = 'Please select the club the player is moving to';
      else if (selectedPlayer && (selectedPlayer.homeClub?.id === selectedClub)) errs.club = 'The player already belongs to this club. Choose a different club';
      if (!selectedSeason) errs.season = 'Please select a season';
      if (Object.keys(errs).length) {
        log.warn('transfer blocked: missing required selection', errs);
        setActionErrors(errs);
        return;
      }
    }
    if (!selectedPlayer) return;
    try {
      setLoading(true);
      const res = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/kca/transfers`, {
        method: 'POST',
        credentials: 'include', headers: {
          'Content-Type': 'application/json',

        },
        body: JSON.stringify({
          playerId: selectedPlayer.id,
          toClubId: selectedClub,
          seasonId: selectedSeason,
        }),
      });
      log.info('transfer response', { status: res.status, ok: res.ok });
      if (res.ok) {
        closeModal();
        refreshAfterAction();
        setSuccessInfo({ title: 'Player Transferred', message: 'Player Has been Transferred to the New Club' });
      } else {
        const message = await apiErrorMessage(res, 'The transfer could not be completed. Please try again.');
        log.error('transfer failed', { status: res.status, message });
        setErrorInfo({ title: 'Transfer failed', message });
      }
    } catch (error) {
      log.error('transfer network/unexpected error', error);
      setErrorInfo({ title: 'Transfer failed', message: await apiErrorMessage(null, '') });
    } finally {
      setLoading(false);
    }
  };

  const computeRegisterErrors = () => {
    const newErrors: Record<string, string> = {};
    const firstNameErr = personNameError(registerForm.firstName, 'First name');
    if (firstNameErr) newErrors.firstName = firstNameErr;
    const lastNameErr = personNameError(registerForm.lastName, 'Last name');
    if (lastNameErr) newErrors.lastName = lastNameErr;
    if (!registerForm.email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(registerForm.email)) {
      newErrors.email = 'Valid email required';
    }
    if (!registerForm.dob) newErrors.dob = 'Required';
    else if (registerForm.dob > latestAllowedDob()) newErrors.dob = `Player must be at least ${MIN_PLAYER_AGE} years old`;
    if (!registerForm.mobile || !isValidPhoneNumber(registerForm.mobile)) newErrors.mobile = 'Invalid mobile number';
    if (!registerForm.seasonId) newErrors.seasonId = 'Select a season';
    if (!registerForm.homeDistrictId) newErrors.homeDistrictId = 'Required';
    if (!registerForm.homeClubId) newErrors.homeClubId = 'Required';
    if (!registerForm.country.trim()) newErrors.country = 'Required';
    return newErrors;
  };

  const validateRegisterForm = () => {
    const newErrors = computeRegisterErrors();
    if (Object.keys(newErrors).length) log.warn('register validation failed', newErrors);
    else log.debug('register validation passed');
    setRegisterErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  // Fields that already show an error are re-checked as the admin edits, so the message disappears
  // the moment the value becomes valid instead of waiting for the next Done click.
  useEffect(() => {
    setRegisterErrors((prev) => {
      const keys = Object.keys(prev).filter((k) => k !== 'submit' && prev[k]);
      if (keys.length === 0) return prev;
      const fresh = computeRegisterErrors();
      const next: Record<string, string> = {};
      keys.forEach((k) => { if (fresh[k]) next[k] = fresh[k]; });
      if (prev.submit) next.submit = prev.submit;
      const same = keys.every((k) => next[k] === prev[k]) && Object.keys(next).length === Object.keys(prev).filter((k) => prev[k]).length;
      return same ? prev : next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registerForm]);

  const handleRegisterSubmit = async () => {
    log.info('register submit started', registerForm);
    if (!validateRegisterForm()) return;
    setRegisterSubmitting(true);
    setRegisterSlow(false);

    // Registration is usually 1-2 s but can be much slower under load: tell the user it's still
    // working after a few seconds, and give up (rather than hang) after a minute.
    const slowTimer = setTimeout(() => {
      log.warn('register is slow', { afterMs: REGISTER_SLOW_MS });
      setRegisterSlow(true);
    }, REGISTER_SLOW_MS);
    const controller = new AbortController();
    const abortTimer = setTimeout(() => controller.abort(), REGISTER_TIMEOUT_MS);
    const startedAt = Date.now();

    try {
      const payload: any = {
        firstName: normalizePersonName(registerForm.firstName),
        lastName: normalizePersonName(registerForm.lastName),
        email: registerForm.email.trim(),
        dateOfBirth: registerForm.dob,
        phone: registerForm.mobile.trim(),
        country: registerForm.country.trim(),
        seasonId: registerForm.seasonId,
        homeDistrictId: registerForm.homeDistrictId,
        homeClubId: registerForm.homeClubId,
      };
      if (registerForm.batting_hand) payload.batting_hand = registerForm.batting_hand;
      if (registerForm.bowling_type) payload.bowling_type = registerForm.bowling_type;
      if (registerForm.role) payload.role = registerForm.role;

      const res = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/kca/register/first-time`, {
        method: 'POST',
        credentials: 'include', headers: {
          'Content-Type': 'application/json',

        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      log.info('register response', { status: res.status, ok: res.ok, tookMs: Date.now() - startedAt });
      if (res.ok) {
        closeModal();
        refreshAfterAction();
        setSuccessInfo({ title: 'Player Registered', message: 'New Player Has been Registered Successfully' });
      } else {
        const message = await apiErrorMessage(res, 'Registration failed. Please check the details and try again.');
        log.error('register failed', { status: res.status, message });
        setRegisterErrors({ submit: message });
      }
    } catch (error) {
      const timedOut = controller.signal.aborted;
      log.error('register network/unexpected error', { timedOut, tookMs: Date.now() - startedAt, error });
      // The request produced no answer (timeout or dropped connection), so we can't know the
      // outcome. The backend saves a player all-or-nothing, but the player may have been saved
      // just before the connection dropped — so point the user at the list before retrying.
      setRegisterErrors({
        submit: timedOut
          ? 'Registration is taking too long and was stopped. The player may not have been saved — check the players list, then try again if they are missing.'
          : 'Connection lost before the server answered. The player may not have been saved — check the players list, then try again if they are missing.',
      });
    } finally {
      clearTimeout(slowTimer);
      clearTimeout(abortTimer);
      setRegisterSlow(false);
      setRegisterSubmitting(false);
    }
  };

  const computeEditErrors = () => {
    const newErrors: Record<string, string> = {};
    const firstNameErr = personNameError(editForm.firstName, 'First name');
    if (firstNameErr) newErrors.firstName = firstNameErr;
    const lastNameErr = personNameError(editForm.lastName, 'Last name');
    if (lastNameErr) newErrors.lastName = lastNameErr;
    if (!editForm.email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(editForm.email)) {
      newErrors.email = 'Valid email required';
    }
    if (!editForm.phone || !isValidPhoneNumber(editForm.phone)) newErrors.phone = 'Invalid mobile number';
    if (!editForm.country.trim()) newErrors.country = 'Required';
    return newErrors;
  };

  const validateEditForm = () => {
    const newErrors = computeEditErrors();
    if (Object.keys(newErrors).length) log.warn('edit validation failed', newErrors);
    else log.debug('edit validation passed');
    setEditErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  useEffect(() => {
    setEditErrors((prev) => {
      const keys = Object.keys(prev).filter((k) => k !== 'submit' && prev[k]);
      if (keys.length === 0) return prev;
      const fresh = computeEditErrors();
      const next: Record<string, string> = {};
      keys.forEach((k) => { if (fresh[k]) next[k] = fresh[k]; });
      if (prev.submit) next.submit = prev.submit;
      const same = keys.every((k) => next[k] === prev[k]) && Object.keys(next).length === Object.keys(prev).filter((k) => prev[k]).length;
      return same ? prev : next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editForm]);

  const handleEditSubmit = async () => {
    log.info('edit submit started', { playerId: selectedPlayer?.id, ...editForm });
    if (!selectedPlayer || !validateEditForm()) return;
    setEditSubmitting(true);
    try {
      const payload: any = {
        firstName: normalizePersonName(editForm.firstName),
        lastName: normalizePersonName(editForm.lastName),
        email: editForm.email.trim(),
        phone: editForm.phone.trim(),
        country: editForm.country.trim(),
      };
      if (editForm.batting_hand) payload.batting_hand = editForm.batting_hand;
      if (editForm.bowling_type) payload.bowling_type = editForm.bowling_type;
      if (editForm.role) payload.role = editForm.role;

      const res = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/kca/players/${selectedPlayer.id}`, {
        method: 'PATCH',
        credentials: 'include', headers: {
          'Content-Type': 'application/json',

        },
        body: JSON.stringify(payload),
      });
      log.info('edit response', { status: res.status, ok: res.ok });
      if (res.ok) {
        closeModal();
        refreshAfterAction();
        setSuccessInfo({ title: 'Player Updated', message: 'Player Details Have been Updated Successfully' });
      } else {
        const message = await apiErrorMessage(res, 'Update failed. Please check the details and try again.');
        log.error('edit failed', { status: res.status, message });
        setEditErrors({ submit: message });
      }
    } catch (error) {
      log.error('edit network/unexpected error', error);
      setEditErrors({ submit: 'Could not reach the server. Please check your internet connection and try again.' });
    } finally {
      setEditSubmitting(false);
    }
  };

  // DELETE /kca/players/:id — soft-deletes the player.
  const handleDeletePlayer = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/kca/players/${deleteTarget.id}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      if (res.ok) {
        setDeleteTarget(null);
        refreshAfterAction();
        setSuccessInfo({ title: 'Player Deleted', message: 'The player has been deleted successfully.' });
      } else {
        const message = await apiErrorMessage(res, 'Could not delete the player. Please try again.');
        setDeleteTarget(null);
        setErrorInfo({ title: 'Could not delete player', message });
      }
    } catch (error) {
      log.warn('delete network/unexpected error', error);
      setDeleteTarget(null);
      setErrorInfo({ title: 'Could not delete player', message: 'Could not reach the server. Please check your internet connection and try again.' });
    } finally {
      setDeleting(false);
    }
  };

  const openManageAction = (player: Player, modal: 'season' | 'guest' | 'transfer') => {
    setManageMenu(null);
    setSelectedPlayer(player);
    if (activeSeasons.length > 0) setSelectedSeason(activeSeasons[0].id);
    setActiveModal(modal);
  };

  const guestPercent = dashboardStats.totalPlayers > 0
    ? Math.round((dashboardStats.guest / dashboardStats.totalPlayers) * 100)
    : 0;

  return (
    <div className="min-h-screen bg-gray-50/50 p-4 font-sans text-gray-900 relative">
      {/* Header + Register Player button */}
      <div className="flex items-center justify-between mb-4">
        <h1 className="text-2xl font-bold text-gray-900">Players</h1>
        {can(PERM.playerRegister) && (
        <button
          onClick={() => setActiveModal('register')}
          className="flex items-center gap-2 bg-[#0F1117] text-white px-4 py-2.5 rounded-xl font-semibold text-sm hover:bg-slate-800 transition-colors"
        >
          <UserPlus className="w-4 h-4" />
          Register Player
        </button>
        )}
      </div>

      {/* Stats cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
        <div className="bg-white border border-gray-100 rounded-2xl p-5 flex items-center justify-between">
          <div>
            <p className="text-sm text-gray-500 mb-2">Total Players</p>
            <p className="text-3xl font-bold text-gray-900">{dashboardStats.totalPlayers}</p>
          </div>
          <div className="w-11 h-11 rounded-full bg-[#F0F5FF] flex items-center justify-center">
            <Users className="w-5 h-5 text-[#4B70C3]" />
          </div>
        </div>
        <div className="bg-white border border-gray-100 rounded-2xl p-5 flex items-center justify-between">
          <div>
            <p className="text-sm text-gray-500 mb-2">Local Players</p>
            <p className="text-3xl font-bold text-gray-900">{dashboardStats.primary}</p>
          </div>
          <div className="w-11 h-11 rounded-full bg-[#F0F5FF] flex items-center justify-center">
            <Shield className="w-5 h-5 text-[#4B70C3]" />
          </div>
        </div>
        <div className="bg-white border border-gray-100 rounded-2xl p-5 flex items-center justify-between">
          <div>
            <p className="text-sm text-gray-500 mb-2">Season Renewals</p>
            <p className="text-3xl font-bold text-gray-900">{String(dashboardStats.renewal).padStart(2, '0')}</p>
          </div>
          <div className="w-11 h-11 rounded-full bg-[#F0F5FF] flex items-center justify-center">
            <RefreshCw className="w-5 h-5 text-[#4B70C3]" />
          </div>
        </div>
        <div className="bg-white border border-gray-100 rounded-2xl p-5 flex items-center justify-between">
          <div>
            <p className="text-sm text-gray-500 mb-2">Guest Player</p>
            <p className="text-3xl font-bold text-gray-900">{guestPercent}%</p>
          </div>
          <div className="w-11 h-11 rounded-full bg-[#F0F5FF] flex items-center justify-center">
            <UserPlus className="w-5 h-5 text-[#4B70C3]" />
          </div>
        </div>
      </div>

      {/* Main Container Card */}
      <div className="bg-white border border-gray-100 rounded-3xl shadow-sm p-6 md:p-8">

        {/* Header Title */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 mb-6">
          <h1 className="text-xl font-bold text-gray-900 w-full sm:w-auto">Recent Registration</h1>
          <div className="flex items-center gap-4 w-full sm:w-auto">
            <div className="relative w-full sm:w-64">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 w-4 h-4" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search player by name"
                className="w-full pl-9 pr-4 py-2 bg-[#FAFBFF] border border-gray-100 rounded-xl text-sm outline-none focus:border-[#4B70C3] text-gray-700"
              />
            </div>
          </div>
        </div>

        {/* Table wrapper */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-gray-100 bg-[#FAFBFF]">
                <th className="py-4 px-6 text-[13px] font-bold text-gray-700 uppercase tracking-wider">Player</th>
                <th className="py-4 px-6 text-[13px] font-bold text-gray-700 uppercase tracking-wider">Home District</th>
                <th className="py-4 px-6 text-[13px] font-bold text-gray-700 uppercase tracking-wider">Club</th>
                <th className="py-4 px-6 text-[13px] font-bold text-gray-700 uppercase tracking-wider">Registration</th>
                <th className="py-4 px-6 text-[13px] font-bold text-gray-700 uppercase tracking-wider text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {visiblePlayers.map((player, index) => {
                const fullName = player.firstName && player.lastName
                  ? `${player.firstName} ${player.lastName}`
                  : (player.name || "Rahul Sharma");
                // Registration for the currently active season (a player has one per season)
                const activeReg = player.registrations?.find(r => r.season?.isActive) ?? player.registrations?.[0];
                const districtName = player.homeDistrict?.name || activeReg?.district?.name || '—';
                const clubName = player.homeClub?.name || activeReg?.club?.name || '—';
                const regType = activeReg?.type
                  ? activeReg.type.charAt(0) + activeReg.type.slice(1).toLowerCase()
                  : '—';

                return (
                  <tr
                    key={player.id || index}
                    onClick={() => router.push(`/admin/players/${player.id}/stats?name=${encodeURIComponent(fullName)}`)}
                    className="hover:bg-gray-50/50 transition-colors cursor-pointer"
                  >
                    {/* Player info column */}
                    <td className="py-4 px-6">
                      <div className="flex items-center gap-3.5">

                        <div>
                          <div className="font-bold text-sm text-blue-600 hover:underline">{fullName}</div>
                          <div className="text-sm text-gray-500">{player.email || "rahul@gmail.com"}</div>
                        </div>
                      </div>
                    </td>

                    {/* District column */}
                    <td className="py-4 px-6 text-sm font-medium text-gray-700">
                      {districtName}
                    </td>

                    {/* Club column */}
                    <td className="py-4 px-6 text-sm font-medium text-gray-700">
                      {clubName}
                    </td>

                    {/* Registration type column */}
                    <td className="py-4 px-6 text-sm font-medium text-gray-700">
                      {regType}
                    </td>

                    {/* Actions column */}
                    <td className="py-4 px-6 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-2.5">
                        {can(PERM.playerEdit) && (
                        <button
                          onClick={() => openEdit(player)}
                          className="w-9 h-9 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg transition-colors flex items-center justify-center cursor-pointer"
                          title="Edit Player"
                          aria-label="Edit player"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        )}
                        {can(PERM.playerDelete) && (
                        <button
                          onClick={() => setDeleteTarget(player)}
                          className="w-9 h-9 bg-red-50 hover:bg-red-100 text-red-600 rounded-lg transition-colors flex items-center justify-center cursor-pointer"
                          title="Delete Player"
                          aria-label="Delete player"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                        )}
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            if (manageMenu?.player.id === player.id) { setManageMenu(null); return; }
                            const r = e.currentTarget.getBoundingClientRect();
                            setManageMenu({ player, top: r.bottom + 6, right: window.innerWidth - r.right });
                          }}
                          className="px-4 h-9 bg-white border border-gray-200 hover:bg-gray-50 text-gray-900 rounded-lg text-sm font-semibold transition-colors cursor-pointer"
                        >
                          Manage
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {playersLoaded && visiblePlayers.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm text-gray-500">
                    {searchQuery.trim()
                      ? `No players found for “${searchQuery.trim()}”. Check the spelling before registering a new player.`
                      : 'No players have been registered yet. Use Register Player to add the first one.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Section — always shown once loaded (a single page when the list is empty) */}
        {playersLoaded && (
        <div className="flex items-center justify-center gap-2 pt-8 pb-2">
          <button
            disabled={currentPage <= 1}
            onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
            className="px-3.5 py-2 rounded-lg border border-gray-200 bg-white text-xs font-semibold text-gray-400 hover:bg-gray-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            ‹ Back
          </button>

          {pageNumbers.map((num) => (
            <button
              key={num}
              onClick={() => setCurrentPage(num)}
              className={`w-9 h-9 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center ${
                currentPage === num
                  ? 'bg-black text-white shadow-sm'
                  : 'border border-gray-200 bg-white text-gray-600 hover:bg-gray-50'
              }`}
            >
              {num}
            </button>
          ))}

          <button
            disabled={currentPage >= totalPages}
            onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
            className="px-3.5 py-2 rounded-lg border border-gray-200 bg-white text-xs font-semibold text-gray-600 hover:bg-gray-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Next ›
          </button>
        </div>
        )}

      </div>

      {/* ================= MODALS ================= */}

      {/* 1. Season Renewal Modal */}
      {activeModal === 'season' && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white w-full max-w-[480px] rounded-3xl p-8 relative text-center shadow-xl">

            <button onClick={closeModal} className="absolute top-6 right-6 text-gray-400 hover:text-gray-700">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
            </button>

            <div className="w-[60px] h-[60px] bg-[#F0F5FF] rounded-full flex items-center justify-center mx-auto mb-3">
              <img src="/Logo.png" alt="Logo" className="w-[30px] h-[30px] object-contain" />
            </div>

            <h2 className="text-2xl font-bold text-gray-900 mb-6">Season Renewal</h2>

            <div className="space-y-4 text-left mb-6">
              <div className="relative">
                <label className="block text-xs font-bold text-gray-900 mb-2">Player<span className="text-red-500"> *</span></label>
                <div
                  onClick={() => setPlayerDropdownOpen(!playerDropdownOpen)}
                  className="w-full p-4 bg-[#FAFBFF] border border-[#E5F0FF] rounded-xl text-sm text-gray-900 flex justify-between items-center cursor-pointer"
                >
                  <span>{selectedPlayer ? (selectedPlayer.firstName ? `${selectedPlayer.firstName} ${selectedPlayer.lastName}` : (selectedPlayer.name || selectedPlayer.email || selectedPlayer.id)) : "Select Player"}</span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#83878D" strokeWidth="2"><polyline points="6 9 12 15 18 9"></polyline></svg>
                </div>
                {actionErrors.player && <p className="text-red-500 text-xs mt-1">{actionErrors.player}</p>}
                {playerDropdownOpen && (
                  <div className="absolute z-10 w-full mt-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-48 overflow-y-auto">
                    {(allPlayers.length > 0 ? allPlayers : playersData).map((p) => (
                      <div
                        key={p.id || p.email}
                        onClick={() => { setSelectedPlayer(p); setPlayerDropdownOpen(false); }}
                        className="p-3 text-sm hover:bg-gray-50 cursor-pointer text-gray-900"
                      >
                        {p.firstName && p.lastName ? `${p.firstName} ${p.lastName}` : (p.name || p.email || p.id)}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="relative">
                <label className="block text-xs font-bold text-gray-900 mb-2">Season<span className="text-red-500"> *</span></label>
                <div
                  onClick={() => setSeasonDropdownOpen(!seasonDropdownOpen)}
                  className="w-full p-4 bg-[#FAFBFF] border border-[#E5F0FF] rounded-xl text-sm text-gray-900 flex justify-between items-center cursor-pointer"
                >
                  <span>{selectedSeason ? activeSeasons.find(s => s.id === selectedSeason)?.name || activeSeasons.find(s => s.id === selectedSeason)?.year || activeSeasons.find(s => s.id === selectedSeason)?.id : "Select Active Season"}</span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#83878D" strokeWidth="2"><polyline points="6 9 12 15 18 9"></polyline></svg>
                </div>
                {actionErrors.season && <p className="text-red-500 text-xs mt-1">{actionErrors.season}</p>}
                {seasonDropdownOpen && (
                  <div className="absolute z-10 w-full mt-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-48 overflow-y-auto">
                    {activeSeasons.map((s) => (
                      <div
                        key={s.id}
                        onClick={() => { setSelectedSeason(s.id); setSeasonDropdownOpen(false); }}
                        className="p-3 text-sm hover:bg-gray-50 cursor-pointer text-gray-900"
                      >
                        {s.name || s.year || s.id}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="relative">
                <label className="block text-xs font-bold text-gray-900 mb-2">Club<span className="text-red-500"> *</span></label>
                <div
                  onClick={() => setClubDropdownOpen(!clubDropdownOpen)}
                  className="w-full p-4 bg-[#FAFBFF] border border-[#E5F0FF] rounded-xl text-sm text-gray-900 flex justify-between items-center cursor-pointer"
                >
                  <span>{selectedClub ? clubs.find(c => c.id === selectedClub)?.name : "Enter Club"}</span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#83878D" strokeWidth="2"><polyline points="6 9 12 15 18 9"></polyline></svg>
                </div>
                {actionErrors.club && <p className="text-red-500 text-xs mt-1">{actionErrors.club}</p>}
                {clubDropdownOpen && (
                  <div className="absolute z-10 w-full bottom-full mb-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-48 overflow-y-auto">
                    {clubs.map((c) => (
                      <div
                        key={c.id}
                        onClick={() => { setSelectedClub(c.id); setClubDropdownOpen(false); }}
                        className="p-3 text-sm hover:bg-gray-50 cursor-pointer text-gray-900"
                      >
                        {c.name}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <button onClick={handleSeasonRenewalSubmit} disabled={loading} className="w-full py-4 bg-black text-white rounded-xl font-bold text-sm hover:bg-[#3b5da8] transition-colors">
              {loading ? "Processing..." : "Done"}
            </button>
          </div>
        </div>
      )}

      {/* 2. Guest Player Modal */}
      {activeModal === 'guest' && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white w-full max-w-[480px] rounded-3xl p-8 relative text-center shadow-xl">

            <button onClick={closeModal} className="absolute top-6 right-6 text-gray-400 hover:text-gray-700">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
            </button>

            <div className="w-[60px] h-[60px] bg-[#F0F5FF] rounded-full flex items-center justify-center mx-auto mb-3">
              <img src="/Logo.png" alt="Logo" className="w-[30px] h-[30px] object-contain" />
            </div>

            <h2 className="text-2xl font-bold text-gray-900 mb-6">Guest Player</h2>

            <div className="space-y-4 text-left mb-6">
              <div className="relative">
                <label className="block text-xs font-bold text-gray-900 mb-2">Player<span className="text-red-500"> *</span></label>
                <div
                  onClick={() => setPlayerDropdownOpen(!playerDropdownOpen)}
                  className="w-full p-4 bg-[#FAFBFF] border border-[#E5F0FF] rounded-xl text-sm text-gray-900 flex justify-between items-center cursor-pointer"
                >
                  <span>{selectedPlayer ? (selectedPlayer.firstName ? `${selectedPlayer.firstName} ${selectedPlayer.lastName}` : (selectedPlayer.name || selectedPlayer.email || selectedPlayer.id)) : "Select Player"}</span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#83878D" strokeWidth="2"><polyline points="6 9 12 15 18 9"></polyline></svg>
                </div>
                {actionErrors.player && <p className="text-red-500 text-xs mt-1">{actionErrors.player}</p>}
                {playerDropdownOpen && (
                  <div className="absolute z-10 w-full mt-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-48 overflow-y-auto">
                    {(allPlayers.length > 0 ? allPlayers : playersData).map((p) => (
                      <div
                        key={p.id || p.email}
                        onClick={() => { setSelectedPlayer(p); setPlayerDropdownOpen(false); }}
                        className="p-3 text-sm hover:bg-gray-50 cursor-pointer text-gray-900"
                      >
                        {p.firstName && p.lastName ? `${p.firstName} ${p.lastName}` : (p.name || p.email || p.id)}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="relative">
                <label className="block text-xs font-bold text-gray-900 mb-2">Season<span className="text-red-500"> *</span></label>
                <div
                  onClick={() => setSeasonDropdownOpen(!seasonDropdownOpen)}
                  className="w-full p-4 bg-[#FAFBFF] border border-[#E5F0FF] rounded-xl text-sm text-gray-900 flex justify-between items-center cursor-pointer"
                >
                  <span>{selectedSeason ? activeSeasons.find(s => s.id === selectedSeason)?.name || activeSeasons.find(s => s.id === selectedSeason)?.year || activeSeasons.find(s => s.id === selectedSeason)?.id : "Select Active Season"}</span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#83878D" strokeWidth="2"><polyline points="6 9 12 15 18 9"></polyline></svg>
                </div>
                {actionErrors.season && <p className="text-red-500 text-xs mt-1">{actionErrors.season}</p>}
                {seasonDropdownOpen && (
                  <div className="absolute z-10 w-full mt-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-48 overflow-y-auto">
                    {activeSeasons.map((s) => (
                      <div
                        key={s.id}
                        onClick={() => { setSelectedSeason(s.id); setSeasonDropdownOpen(false); }}
                        className="p-3 text-sm hover:bg-gray-50 cursor-pointer text-gray-900"
                      >
                        {s.name || s.year || s.id}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="relative">
                <label className="block text-xs font-bold text-gray-900 mb-2">Guest District<span className="text-red-500"> *</span></label>
                <div
                  onClick={() => setDistrictDropdownOpen(!districtDropdownOpen)}
                  className="w-full p-4 bg-[#FAFBFF] border border-[#E5F0FF] rounded-xl text-sm text-gray-900 flex justify-between items-center cursor-pointer"
                >
                  <span>{guestDistrict ? districts.find(d => d.id === guestDistrict)?.name : "Enter Guest District"}</span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#83878D" strokeWidth="2"><polyline points="6 9 12 15 18 9"></polyline></svg>
                </div>
                {actionErrors.district && <p className="text-red-500 text-xs mt-1">{actionErrors.district}</p>}
                {districtDropdownOpen && (
                  <div className="absolute z-10 w-full mt-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-48 overflow-y-auto">
                    {districts.map((d) => (
                      <div
                        key={d.id}
                        onClick={() => {
                          setGuestDistrict(d.id);
                          setDistrictDropdownOpen(false);
                          fetchClubs(d.id);
                        }}
                        className="p-3 text-sm hover:bg-gray-50 cursor-pointer text-gray-900"
                      >
                        {d.name}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="relative">
                <label className="block text-xs font-bold text-gray-900 mb-2">Club<span className="text-red-500"> *</span></label>
                <div
                  onClick={() => setClubDropdownOpen(!clubDropdownOpen)}
                  className="w-full p-4 bg-[#FAFBFF] border border-[#E5F0FF] rounded-xl text-sm text-gray-900 flex justify-between items-center cursor-pointer"
                >
                  <span>{selectedClub ? clubs.find(c => c.id === selectedClub)?.name : "Enter Club"}</span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#83878D" strokeWidth="2"><polyline points="6 9 12 15 18 9"></polyline></svg>
                </div>
                {actionErrors.club && <p className="text-red-500 text-xs mt-1">{actionErrors.club}</p>}
                {clubDropdownOpen && (
                  <div className="absolute z-10 w-full bottom-full mb-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-48 overflow-y-auto">
                    {clubs.map((c) => (
                      <div
                        key={c.id}
                        onClick={() => { setSelectedClub(c.id); setClubDropdownOpen(false); }}
                        className="p-3 text-sm hover:bg-gray-50 cursor-pointer text-gray-900"
                      >
                        {c.name}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <button onClick={handleGuestPlayerSubmit} disabled={loading} className="w-full py-4 bg-black text-white rounded-xl font-bold text-sm hover:bg-[#3b5da8] transition-colors">
              {loading ? "Processing..." : "Done"}
            </button>
          </div>
        </div>
      )}
      {/* 3. Inter-Club Transfer Modal */}
      {activeModal === 'transfer' && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white w-full max-w-[480px] rounded-3xl p-8 relative text-center shadow-xl">

            <button onClick={closeModal} className="absolute top-6 right-6 text-gray-400 hover:text-gray-700">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
            </button>

            <div className="w-[60px] h-[60px] bg-[#F0F5FF] rounded-full flex items-center justify-center mx-auto mb-3">
              <img src="/Logo.png" alt="Logo" className="w-[30px] h-[30px] object-contain" />
            </div>

            <h2 className="text-2xl font-bold text-gray-900 mb-6">Inter- Club Transfer</h2>

            <div className="space-y-4 text-left mb-6">
              <div className="relative">
                <label className="block text-xs font-bold text-gray-900 mb-2">Player<span className="text-red-500"> *</span></label>
                <div
                  onClick={() => setPlayerDropdownOpen(!playerDropdownOpen)}
                  className="w-full p-4 bg-[#FAFBFF] border border-[#E5F0FF] rounded-xl text-sm text-gray-900 flex justify-between items-center cursor-pointer"
                >
                  <span>{selectedPlayer ? (selectedPlayer.firstName ? `${selectedPlayer.firstName} ${selectedPlayer.lastName}` : (selectedPlayer.name || selectedPlayer.email || selectedPlayer.id)) : "Select Player"}</span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#83878D" strokeWidth="2"><polyline points="6 9 12 15 18 9"></polyline></svg>
                </div>
                {actionErrors.player && <p className="text-red-500 text-xs mt-1">{actionErrors.player}</p>}
                {playerDropdownOpen && (
                  <div className="absolute z-10 w-full mt-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-48 overflow-y-auto">
                    {(allPlayers.length > 0 ? allPlayers : playersData).map((p) => (
                      <div
                        key={p.id || p.email}
                        onClick={() => { setSelectedPlayer(p); setPlayerDropdownOpen(false); }}
                        className="p-3 text-sm hover:bg-gray-50 cursor-pointer text-gray-900"
                      >
                        {p.firstName && p.lastName ? `${p.firstName} ${p.lastName}` : (p.name || p.email || p.id)}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="relative">
                <label className="block text-xs font-bold text-gray-900 mb-2">Club<span className="text-red-500"> *</span></label>
                <div
                  onClick={() => setClubDropdownOpen(!clubDropdownOpen)}
                  className="w-full p-4 bg-[#FAFBFF] border border-[#E5F0FF] rounded-xl text-sm text-gray-900 flex justify-between items-center cursor-pointer"
                >
                  <span>{selectedClub ? clubs.find(c => c.id === selectedClub)?.name : "Enter Club"}</span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#83878D" strokeWidth="2"><polyline points="6 9 12 15 18 9"></polyline></svg>
                </div>
                {actionErrors.club && <p className="text-red-500 text-xs mt-1">{actionErrors.club}</p>}
                {clubDropdownOpen && (
                  <div className="absolute z-10 w-full mt-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-48 overflow-y-auto">
                    {clubs.map((c) => (
                      <div
                        key={c.id}
                        onClick={() => { setSelectedClub(c.id); setClubDropdownOpen(false); }}
                        className="p-3 text-sm hover:bg-gray-50 cursor-pointer text-gray-900"
                      >
                        {c.name}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="relative">
                <label className="block text-xs font-bold text-gray-900 mb-2">Season<span className="text-red-500"> *</span></label>
                <div
                  onClick={() => setSeasonDropdownOpen(!seasonDropdownOpen)}
                  className="w-full p-4 bg-[#FAFBFF] border border-[#E5F0FF] rounded-xl text-sm text-gray-900 flex justify-between items-center cursor-pointer"
                >
                  <span>{selectedSeason ? activeSeasons.find(s => s.id === selectedSeason)?.name || activeSeasons.find(s => s.id === selectedSeason)?.year || activeSeasons.find(s => s.id === selectedSeason)?.id : "Select Active Season"}</span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#83878D" strokeWidth="2"><polyline points="6 9 12 15 18 9"></polyline></svg>
                </div>
                {actionErrors.season && <p className="text-red-500 text-xs mt-1">{actionErrors.season}</p>}
                {seasonDropdownOpen && (
                  <div className="absolute z-10 w-full bottom-full mb-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-48 overflow-y-auto">
                    {activeSeasons.map((s) => (
                      <div
                        key={s.id}
                        onClick={() => { setSelectedSeason(s.id); setSeasonDropdownOpen(false); }}
                        className="p-3 text-sm hover:bg-gray-50 cursor-pointer text-gray-900"
                      >
                        {s.name || s.year || s.id}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-900 mb-2">Reason</label>
                <input
                  type="text"
                  value={transferReason}
                  onChange={(e) => setTransferReason(e.target.value)}
                  placeholder="Reason of Transfer"
                  className="w-full p-4 bg-[#FAFBFF] border border-[#E5F0FF] rounded-xl text-sm text-gray-900 outline-none focus:border-[#4B70C3]"
                />
              </div>
            </div>

            <button onClick={handleTransferSubmit} disabled={loading} className="w-full py-4 bg-black text-white rounded-xl font-bold text-sm hover:bg-[#3b5da8] transition-colors">
              {loading ? "Processing..." : "Done"}
            </button>
          </div>
        </div>
      )}

      {/* 4. Register Player Modal */}
      {activeModal === 'register' && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white w-full max-w-[480px] rounded-3xl p-8 relative text-center shadow-xl max-h-[90vh] overflow-y-auto">

            <button onClick={closeModal} className="absolute top-6 right-6 text-gray-400 hover:text-gray-700">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
            </button>

            <div className="w-[60px] h-[60px] bg-[#F0F5FF] rounded-full flex items-center justify-center mx-auto mb-3">
              <img src="/Logo.png" alt="Logo" className="w-[30px] h-[30px] object-contain" />
            </div>

            <h2 className="text-2xl font-bold text-gray-900 mb-6">Player Registration</h2>

            <div className="space-y-4 text-left mb-6">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-gray-900 mb-2">First Name<span className="text-red-500"> *</span></label>
                  <input
                    type="text"
                    value={registerForm.firstName}
                    onChange={(e) => { setRegisterForm({ ...registerForm, firstName: e.target.value }); setRegisterErrors((prev) => ({ ...prev, firstName: e.target.value ? personNameError(e.target.value, 'First name') : '' })); }}
                    placeholder="Enter Your First Name"
                    className={`w-full p-4 bg-[#FAFBFF] border ${registerErrors.firstName ? 'border-red-400' : 'border-[#E5F0FF]'} rounded-xl text-sm text-gray-900 outline-none focus:border-[#4B70C3]`}
                  />
                  {registerErrors.firstName && <p className="text-red-500 text-xs mt-1">{registerErrors.firstName}</p>}
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-900 mb-2">Last Name<span className="text-red-500"> *</span></label>
                  <input
                    type="text"
                    value={registerForm.lastName}
                    onChange={(e) => { setRegisterForm({ ...registerForm, lastName: e.target.value }); setRegisterErrors((prev) => ({ ...prev, lastName: e.target.value ? personNameError(e.target.value, 'Last name') : '' })); }}
                    placeholder="Enter Your Last Name"
                    className={`w-full p-4 bg-[#FAFBFF] border ${registerErrors.lastName ? 'border-red-400' : 'border-[#E5F0FF]'} rounded-xl text-sm text-gray-900 outline-none focus:border-[#4B70C3]`}
                  />
                  {registerErrors.lastName && <p className="text-red-500 text-xs mt-1">{registerErrors.lastName}</p>}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-900 mb-2">Email<span className="text-red-500"> *</span></label>
                <input
                  type="email"
                  value={registerForm.email}
                  onChange={(e) => setRegisterForm({ ...registerForm, email: e.target.value })}
                  placeholder="Enter Email Address"
                  className={`w-full p-4 bg-[#FAFBFF] border ${registerErrors.email ? 'border-red-400' : 'border-[#E5F0FF]'} rounded-xl text-sm text-gray-900 outline-none focus:border-[#4B70C3]`}
                />
                {registerErrors.email && <p className="text-red-500 text-xs mt-1">{registerErrors.email}</p>}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-gray-900 mb-2">Date of Birth<span className="text-red-500"> *</span></label>
                  <input
                    type="date"
                    max={latestAllowedDob()}
                    value={registerForm.dob}
                    onChange={(e) => setRegisterForm({ ...registerForm, dob: e.target.value })}
                    onClick={(e) => e.currentTarget.showPicker?.()}
                    className={`w-full p-4 bg-[#FAFBFF] border ${registerErrors.dob ? 'border-red-400' : 'border-[#E5F0FF]'} rounded-xl text-sm text-gray-900 outline-none focus:border-[#4B70C3] cursor-pointer`}
                  />
                  {registerErrors.dob && <p className="text-red-500 text-xs mt-1">{registerErrors.dob}</p>}
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-900 mb-2">Mobile No.<span className="text-red-500"> *</span></label>
                  <div className={`w-full px-4 py-3.5 bg-[#FAFBFF] border ${registerErrors.mobile ? 'border-red-400' : 'border-[#E5F0FF]'} rounded-xl`}>
                    <PhoneInput

                      countrySelectComponent={CountrySelect}
                      international
                      defaultCountry="IN"
                      value={sanitizeToE164(registerForm.mobile)}
                      onChange={(val) => setRegisterForm({ ...registerForm, mobile: val || '' })}
                      className="text-sm text-gray-900 outline-none"
                    />
                  </div>
                  {registerErrors.mobile && <p className="text-red-500 text-xs mt-1">{registerErrors.mobile}</p>}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-900 mb-2">Country<span className="text-red-500"> *</span></label>
                <input
                  type="text"
                  value={registerForm.country}
                  onChange={(e) => setRegisterForm({ ...registerForm, country: e.target.value })}
                  placeholder="Enter Country"
                  className={`w-full p-4 bg-[#FAFBFF] border ${registerErrors.country ? 'border-red-400' : 'border-[#E5F0FF]'} rounded-xl text-sm text-gray-900 outline-none focus:border-[#4B70C3]`}
                />
                {registerErrors.country && <p className="text-red-500 text-xs mt-1">{registerErrors.country}</p>}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="relative">
                  <label className="block text-xs font-bold text-gray-900 mb-2">Batting Hand</label>
                  <div
                    onClick={() => setRegisterBattingHandDropdownOpen(!registerBattingHandDropdownOpen)}
                    className="w-full p-4 bg-[#FAFBFF] border border-[#E5F0FF] rounded-xl text-sm text-gray-900 flex justify-between items-center cursor-pointer"
                  >
                    <span className={registerForm.batting_hand ? "text-gray-900" : "text-gray-400"}>
                      {registerForm.batting_hand || "Select Batting Hand"}
                    </span>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#83878D" strokeWidth="2"><polyline points="6 9 12 15 18 9"></polyline></svg>
                  </div>
                  {registerBattingHandDropdownOpen && (
                    <div className="absolute z-10 w-full bottom-full mb-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-48 overflow-y-auto">
                      {battingHandOptions.map((opt) => (
                        <div
                          key={opt}
                          onClick={() => { setRegisterForm({ ...registerForm, batting_hand: opt }); setRegisterBattingHandDropdownOpen(false); }}
                          className="p-3 text-sm hover:bg-gray-50 cursor-pointer text-gray-900"
                        >
                          {opt}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="relative">
                  <label className="block text-xs font-bold text-gray-900 mb-2">Bowling Type</label>
                  <div
                    onClick={() => setRegisterBowlingTypeDropdownOpen(!registerBowlingTypeDropdownOpen)}
                    className="w-full p-4 bg-[#FAFBFF] border border-[#E5F0FF] rounded-xl text-sm text-gray-900 flex justify-between items-center cursor-pointer"
                  >
                    <span className={`truncate ${registerForm.bowling_type ? "text-gray-900" : "text-gray-400"}`}>
                      {registerForm.bowling_type || "Select Bowling Type"}
                    </span>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#83878D" strokeWidth="2"><polyline points="6 9 12 15 18 9"></polyline></svg>
                  </div>
                  {registerBowlingTypeDropdownOpen && (
                    <div className="absolute z-10 w-full bottom-full mb-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-48 overflow-y-auto">
                      {bowlingTypeOptions.map((opt) => (
                        <div
                          key={opt}
                          onClick={() => { setRegisterForm({ ...registerForm, bowling_type: opt }); setRegisterBowlingTypeDropdownOpen(false); }}
                          className="p-3 text-sm hover:bg-gray-50 cursor-pointer text-gray-900"
                        >
                          {opt}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="relative">
                <label className="block text-xs font-bold text-gray-900 mb-2">Role</label>
                <div
                  onClick={() => setRegisterRoleDropdownOpen(!registerRoleDropdownOpen)}
                  className="w-full p-4 bg-[#FAFBFF] border border-[#E5F0FF] rounded-xl text-sm text-gray-900 flex justify-between items-center cursor-pointer"
                >
                  <span className={`truncate ${registerForm.role ? "text-gray-900" : "text-gray-400"}`}>
                    {registerForm.role || "Select Role"}
                  </span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#83878D" strokeWidth="2"><polyline points="6 9 12 15 18 9"></polyline></svg>
                </div>
                {registerRoleDropdownOpen && (
                  <div className="absolute z-10 w-full bottom-full mb-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-48 overflow-y-auto">
                    {roleOptions.map((opt) => (
                      <div
                        key={opt}
                        onClick={() => { setRegisterForm({ ...registerForm, role: opt }); setRegisterRoleDropdownOpen(false); }}
                        className={`p-3 text-sm hover:bg-gray-50 cursor-pointer text-gray-900 ${registerForm.role === opt ? 'bg-gray-50 font-semibold' : ''}`}
                      >
                        {opt}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="relative">
                <label className="block text-xs font-bold text-gray-900 mb-2">Season<span className="text-red-500"> *</span></label>
                <div
                  onClick={() => setRegisterSeasonDropdownOpen(!registerSeasonDropdownOpen)}
                  className={`w-full p-4 bg-[#FAFBFF] border ${registerErrors.seasonId ? 'border-red-400' : 'border-[#E5F0FF]'} rounded-xl text-sm text-gray-900 flex justify-between items-center cursor-pointer`}
                >
                  <span>{registerForm.seasonId ? (activeSeasons.find(s => s.id === registerForm.seasonId)?.name || activeSeasons.find(s => s.id === registerForm.seasonId)?.year) : "Select Active Season"}</span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#83878D" strokeWidth="2"><polyline points="6 9 12 15 18 9"></polyline></svg>
                </div>
                {registerSeasonDropdownOpen && (
                  <div className="absolute z-10 w-full mt-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-48 overflow-y-auto">
                    {activeSeasons.length === 0 ? (
                      <div className="p-3 text-sm text-gray-400">No active seasons</div>
                    ) : activeSeasons.map((s) => (
                      <div
                        key={s.id}
                        onClick={() => { setRegisterForm({ ...registerForm, seasonId: s.id }); setRegisterSeasonDropdownOpen(false); }}
                        className="p-3 text-sm hover:bg-gray-50 cursor-pointer text-gray-900"
                      >
                        {s.name || s.year || s.id}
                      </div>
                    ))}
                  </div>
                )}
                {registerErrors.seasonId && <p className="text-red-500 text-xs mt-1">{registerErrors.seasonId}</p>}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="relative">
                  <label className="block text-xs font-bold text-gray-900 mb-2">Home District<span className="text-red-500"> *</span></label>
                  <div
                    onClick={() => setRegisterDistrictDropdownOpen(!registerDistrictDropdownOpen)}
                    className={`w-full p-4 bg-[#FAFBFF] border ${registerErrors.homeDistrictId ? 'border-red-400' : 'border-[#E5F0FF]'} rounded-xl text-sm text-gray-900 flex justify-between items-center cursor-pointer`}
                  >
                    <span className="truncate">{registerForm.homeDistrictId ? districts.find(d => d.id === registerForm.homeDistrictId)?.name : "Select Home District"}</span>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#83878D" strokeWidth="2"><polyline points="6 9 12 15 18 9"></polyline></svg>
                  </div>
                  {registerDistrictDropdownOpen && (
                    <div className="absolute z-10 w-full bottom-full mb-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-48 overflow-y-auto">
                      {districts.map((d) => (
                        <div
                          key={d.id}
                          onClick={() => {
                            setRegisterForm({ ...registerForm, homeDistrictId: d.id, homeClubId: '' });
                            setRegisterDistrictDropdownOpen(false);
                            fetchRegisterClubs(d.id);
                          }}
                          className="p-3 text-sm hover:bg-gray-50 cursor-pointer text-gray-900"
                        >
                          {d.name}
                        </div>
                      ))}
                    </div>
                  )}
                  {registerErrors.homeDistrictId && <p className="text-red-500 text-xs mt-1">{registerErrors.homeDistrictId}</p>}
                </div>

                <div className="relative">
                  <label className="block text-xs font-bold text-gray-900 mb-2">Home Club<span className="text-red-500"> *</span></label>
                  <div
                    onClick={() => registerForm.homeDistrictId && setRegisterClubDropdownOpen(!registerClubDropdownOpen)}
                    className={`w-full p-4 bg-[#FAFBFF] border ${registerErrors.homeClubId ? 'border-red-400' : 'border-[#E5F0FF]'} rounded-xl text-sm text-gray-900 flex justify-between items-center ${registerForm.homeDistrictId ? 'cursor-pointer' : 'cursor-not-allowed text-gray-400'}`}
                  >
                    <span className="truncate">
                      {registerForm.homeClubId
                        ? registerClubs.find(c => c.id === registerForm.homeClubId)?.name
                        : (registerForm.homeDistrictId ? "Select Home Club" : "Select district first")}
                    </span>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#83878D" strokeWidth="2"><polyline points="6 9 12 15 18 9"></polyline></svg>
                  </div>
                  {registerClubDropdownOpen && registerForm.homeDistrictId && (
                    <div className="absolute z-10 w-full bottom-full mb-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-48 overflow-y-auto">
                      {registerClubsLoading ? (
                        <div className="p-3 text-sm text-gray-400">Loading clubs…</div>
                      ) : registerClubs.length === 0 ? (
                        <div className="p-3 text-sm text-gray-400">No clubs available for this district</div>
                      ) : (
                        registerClubs.map((c) => (
                          <div
                            key={c.id}
                            onClick={() => { setRegisterForm({ ...registerForm, homeClubId: c.id }); setRegisterClubDropdownOpen(false); }}
                            className="p-3 text-sm hover:bg-gray-50 cursor-pointer text-gray-900"
                          >
                            {c.name}
                          </div>
                        ))
                      )}
                    </div>
                  )}
                  {registerErrors.homeClubId && <p className="text-red-500 text-xs mt-1">{registerErrors.homeClubId}</p>}
                </div>
              </div>

              {registerErrors.submit && <p className="text-red-500 text-sm text-center">{registerErrors.submit}</p>}
              {registerSubmitting && registerSlow && (
                <p className="text-amber-600 text-sm text-center">Still working… this is taking longer than usual. Please don&apos;t close this window or click again.</p>
              )}
            </div>

            <button onClick={handleRegisterSubmit} disabled={registerSubmitting} className="w-full py-4 bg-black text-white rounded-xl font-bold text-sm hover:bg-[#3b5da8] transition-colors disabled:opacity-50">
              {registerSubmitting ? (registerSlow ? "Still registering..." : "Registering...") : "Done"}
            </button>
          </div>
        </div>
      )}

      {/* 5. Edit Player Modal */}
      {activeModal === 'edit' && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white w-full max-w-[480px] rounded-3xl p-8 relative text-center shadow-xl max-h-[90vh] overflow-y-auto">

            <button onClick={closeModal} className="absolute top-6 right-6 text-gray-400 hover:text-gray-700">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
            </button>

            <div className="w-[60px] h-[60px] bg-[#F0F5FF] rounded-full flex items-center justify-center mx-auto mb-3">
              <img src="/Logo.png" alt="Logo" className="w-[30px] h-[30px] object-contain" />
            </div>

            <h2 className="text-2xl font-bold text-gray-900 mb-6">Edit Player Details</h2>

            <div className="space-y-4 text-left mb-6">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-gray-900 mb-2">First Name<span className="text-red-500"> *</span></label>
                  <input
                    type="text"
                    value={editForm.firstName}
                    onChange={(e) => { setEditForm({ ...editForm, firstName: e.target.value }); setEditErrors((prev) => ({ ...prev, firstName: e.target.value ? personNameError(e.target.value, 'First name') : '' })); }}
                    placeholder="Enter First Name"
                    className={`w-full p-4 bg-[#FAFBFF] border ${editErrors.firstName ? 'border-red-400' : 'border-[#E5F0FF]'} rounded-xl text-sm text-gray-900 outline-none focus:border-[#4B70C3]`}
                  />
                  {editErrors.firstName && <p className="text-red-500 text-xs mt-1">{editErrors.firstName}</p>}
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-900 mb-2">Last Name<span className="text-red-500"> *</span></label>
                  <input
                    type="text"
                    value={editForm.lastName}
                    onChange={(e) => { setEditForm({ ...editForm, lastName: e.target.value }); setEditErrors((prev) => ({ ...prev, lastName: e.target.value ? personNameError(e.target.value, 'Last name') : '' })); }}
                    placeholder="Enter Last Name"
                    className={`w-full p-4 bg-[#FAFBFF] border ${editErrors.lastName ? 'border-red-400' : 'border-[#E5F0FF]'} rounded-xl text-sm text-gray-900 outline-none focus:border-[#4B70C3]`}
                  />
                  {editErrors.lastName && <p className="text-red-500 text-xs mt-1">{editErrors.lastName}</p>}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-900 mb-2">Email<span className="text-red-500"> *</span></label>
                <input
                  type="email"
                  value={editForm.email}
                  onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                  placeholder="Enter Email Address"
                  className={`w-full p-4 bg-[#FAFBFF] border ${editErrors.email ? 'border-red-400' : 'border-[#E5F0FF]'} rounded-xl text-sm text-gray-900 outline-none focus:border-[#4B70C3]`}
                />
                {editErrors.email && <p className="text-red-500 text-xs mt-1">{editErrors.email}</p>}
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-900 mb-2">Mobile No.<span className="text-red-500"> *</span></label>
                <div className={`w-full px-4 py-3.5 bg-[#FAFBFF] border ${editErrors.phone ? 'border-red-400' : 'border-[#E5F0FF]'} rounded-xl`}>
                  <PhoneInput

                    countrySelectComponent={CountrySelect}
                    international
                    defaultCountry="IN"
                    value={sanitizeToE164(editForm.phone)}
                    onChange={(val) => setEditForm({ ...editForm, phone: val || '' })}
                    className="text-sm text-gray-900 outline-none"
                  />
                </div>
                {editErrors.phone && <p className="text-red-500 text-xs mt-1">{editErrors.phone}</p>}
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-900 mb-2">Country<span className="text-red-500"> *</span></label>
                <input
                  type="text"
                  value={editForm.country}
                  onChange={(e) => setEditForm({ ...editForm, country: e.target.value })}
                  placeholder="Enter Country"
                  className={`w-full p-4 bg-[#FAFBFF] border ${editErrors.country ? 'border-red-400' : 'border-[#E5F0FF]'} rounded-xl text-sm text-gray-900 outline-none focus:border-[#4B70C3]`}
                />
                {editErrors.country && <p className="text-red-500 text-xs mt-1">{editErrors.country}</p>}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="relative">
                  <label className="block text-xs font-bold text-gray-900 mb-2">Batting Hand</label>
                  <div
                    onClick={() => setEditBattingHandDropdownOpen(!editBattingHandDropdownOpen)}
                    className="w-full p-4 bg-[#FAFBFF] border border-[#E5F0FF] rounded-xl text-sm text-gray-900 flex justify-between items-center cursor-pointer"
                  >
                    <span className={editForm.batting_hand ? "text-gray-900" : "text-gray-400"}>
                      {editForm.batting_hand || "Select Batting Hand"}
                    </span>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#83878D" strokeWidth="2"><polyline points="6 9 12 15 18 9"></polyline></svg>
                  </div>
                  {editBattingHandDropdownOpen && (
                    <div className="absolute z-10 w-full bottom-full mb-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-48 overflow-y-auto">
                      {battingHandOptions.map((opt) => (
                        <div
                          key={opt}
                          onClick={() => { setEditForm({ ...editForm, batting_hand: opt }); setEditBattingHandDropdownOpen(false); }}
                          className="p-3 text-sm hover:bg-gray-50 cursor-pointer text-gray-900"
                        >
                          {opt}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="relative">
                  <label className="block text-xs font-bold text-gray-900 mb-2">Bowling Type</label>
                  <div
                    onClick={() => setEditBowlingTypeDropdownOpen(!editBowlingTypeDropdownOpen)}
                    className="w-full p-4 bg-[#FAFBFF] border border-[#E5F0FF] rounded-xl text-sm text-gray-900 flex justify-between items-center cursor-pointer"
                  >
                    <span className={`truncate ${editForm.bowling_type ? "text-gray-900" : "text-gray-400"}`}>
                      {editForm.bowling_type || "Select Bowling Type"}
                    </span>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#83878D" strokeWidth="2"><polyline points="6 9 12 15 18 9"></polyline></svg>
                  </div>
                  {editBowlingTypeDropdownOpen && (
                    <div className="absolute z-10 w-full bottom-full mb-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-48 overflow-y-auto">
                      {bowlingTypeOptions.map((opt) => (
                        <div
                          key={opt}
                          onClick={() => { setEditForm({ ...editForm, bowling_type: opt }); setEditBowlingTypeDropdownOpen(false); }}
                          className="p-3 text-sm hover:bg-gray-50 cursor-pointer text-gray-900"
                        >
                          {opt}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="relative">
                <label className="block text-xs font-bold text-gray-900 mb-2">Role</label>
                <div
                  onClick={() => setEditRoleDropdownOpen(!editRoleDropdownOpen)}
                  className="w-full p-4 bg-[#FAFBFF] border border-[#E5F0FF] rounded-xl text-sm text-gray-900 flex justify-between items-center cursor-pointer"
                >
                  <span className={`truncate ${editForm.role ? "text-gray-900" : "text-gray-400"}`}>
                    {editForm.role || "Select Role"}
                  </span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#83878D" strokeWidth="2"><polyline points="6 9 12 15 18 9"></polyline></svg>
                </div>
                {editRoleDropdownOpen && (
                  <div className="absolute z-10 w-full bottom-full mb-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-48 overflow-y-auto">
                    {roleOptions.map((opt) => (
                      <div
                        key={opt}
                        onClick={() => { setEditForm({ ...editForm, role: opt }); setEditRoleDropdownOpen(false); }}
                        className={`p-3 text-sm hover:bg-gray-50 cursor-pointer text-gray-900 ${editForm.role === opt ? 'bg-gray-50 font-semibold' : ''}`}
                      >
                        {opt}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {editErrors.submit && <p className="text-red-500 text-sm text-center">{editErrors.submit}</p>}
            </div>

            <button onClick={handleEditSubmit} disabled={editSubmitting} className="w-full py-4 bg-black text-white rounded-xl font-bold text-sm hover:bg-[#3b5da8] transition-colors disabled:opacity-50">
              {editSubmitting ? "Updating..." : "Done"}
            </button>
          </div>
        </div>
      )}

      {/* Manage dropdown */}
      {manageMenu && (
        <div
          className="fixed z-50 w-[300px] rounded-2xl bg-white p-3 shadow-2xl border border-gray-100 space-y-2"
          style={{ top: manageMenu.top, right: manageMenu.right }}
          onClick={(e) => e.stopPropagation()}
        >
          {([
            { key: 'season', icon: <RefreshCw className="w-4 h-4 text-blue-600" />, title: 'Season Renewal', sub: 'Renew for the next season' },
            { key: 'guest', icon: <UserPlus className="w-4 h-4 text-blue-600" />, title: 'Make Guest Player', sub: 'Mark as a guest player' },
            { key: 'transfer', icon: <ArrowLeftRight className="w-4 h-4 text-blue-600" />, title: 'Inter Club Transfer', sub: 'Move to another club' },
          ] as const).map((item) => (
            <button
              key={item.key}
              onClick={() => openManageAction(manageMenu.player, item.key)}
              className="w-full flex items-center gap-3 rounded-xl border border-gray-100 px-4 py-3 text-left hover:bg-gray-50 transition-colors cursor-pointer"
            >
              {item.icon}
              <span>
                <span className="block text-sm font-bold text-gray-900">{item.title}</span>
                <span className="block text-xs text-gray-500">{item.sub}</span>
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Delete confirmation */}
      {deleteTarget && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white w-full max-w-[400px] rounded-3xl p-7 text-center shadow-xl">
            <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto mb-4">
              <Trash2 className="w-5 h-5" />
            </div>
            <h2 className="text-xl font-bold text-gray-900 mb-2">Delete Player?</h2>
            <p className="text-sm text-gray-500 mb-6">
              {`${deleteTarget.firstName || ''} ${deleteTarget.lastName || ''}`.trim() || deleteTarget.name || 'This player'} will be removed from the players list.
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                className="flex-1 py-3 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={handleDeletePlayer}
                disabled={deleting}
                className="flex-1 py-3 rounded-xl bg-red-600 text-white text-sm font-semibold hover:bg-red-700 cursor-pointer disabled:opacity-50"
              >
                {deleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Success modal — shared across register / season renewal / guest / transfer / edit */}
      <StatusModal
        isOpen={!!errorInfo}
        onClose={() => setErrorInfo(null)}
        type="error"
        title={errorInfo?.title || ''}
        message={errorInfo?.message || ''}
      />
      <StatusModal
        isOpen={!!successInfo}
        onClose={() => setSuccessInfo(null)}
        type="success"
        title={successInfo?.title || ''}
        message={successInfo?.message || ''}
      />

    </div>
  )
}

export default ActivePlayers