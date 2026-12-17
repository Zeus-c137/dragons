/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { UserProfile, SubscriptionItem, SubscribedNode, SystemStats, NotificationItem } from "./types";
import AuthView from "./components/AuthView";
import DashboardView from "./components/DashboardView";
import CatalogView from "./components/CatalogView";
import IncomeView from "./components/IncomeView";
import CollectionView from "./components/CollectionView";
import DepositView from "./components/DepositView";
import WithdrawView from "./components/WithdrawView";
import ReferralView from "./components/ReferralView";
import BindAccountView from "./components/BindAccountView";
import GuideView from "./components/GuideView";
import ChatView from "./components/ChatView";
import TransactionHistoryView from "./components/TransactionHistoryView";
import VipTasksPage from "./components/VipTasksPage";
import StreaksPage from "./components/StreaksPage";
import AlertsView from "./components/AlertsView";
import AdminView from "./components/AdminView";
import { BrandLogo } from "./components/BrandLogo";
import { notify } from "./lib/notify";
import { useCurrency } from "./currency";

import confetti from "canvas-confetti";
import {
  X,
  Wallet
} from "lucide-react";

import homeNavIcon from "@/src/assets/svg/home.svg";
import depositNavIcon from "@/src/assets/svg/deposit.svg";
import withdrawNavIcon from "@/src/assets/svg/withdraw.svg";
import cornIcon from "@/src/assets/svg/corn.svg";
import inviteNavIcon from "@/src/assets/svg/invite.svg";
import tractorNavIcon from "@/src/assets/svg/tractor.svg";
import { animate, motion, AnimatePresence, useMotionValue } from "motion/react";

import { ThemeProvider } from "./context/ThemeContext";
import { fixGitHubImageUrl } from "./utils/imageUtils";
import { useGatedInterval, useAbortSignal } from "./hooks/useGatedInterval";
import { useReducedMotion } from "./hooks/useReducedMotion";
import { fetchJsonWithSignal } from "./utils/abortableFetch";
import { sortRuns } from "./utils/runs";

const MAIN_NAV_KEYS = ["dashboard", "collection", "deposit", "withdraw", "referral"] as const;
type MainNavKey = (typeof MAIN_NAV_KEYS)[number];

function mainNavKeyForTab(tab: string): MainNavKey {
  if (tab === "collection" || tab === "deposit" || tab === "withdraw" || tab === "referral") return tab;
  return "dashboard";
}

/** Farm/my-chicks backdrop image that hides itself when the URL fails so no
 *  broken-image glyph ever shows inside the app frame. */
function FarmBackdropImage({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);
  if (failed) return null;
  return (
    <img
      src={src}
      alt=""
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}

type AnimatedWithdrawableBalanceProps = {
  amount: number;
  formatCurrency: (amount: number) => string;
  animationRequestId: number;
};

function AnimatedWithdrawableBalance({ amount, formatCurrency, animationRequestId }: AnimatedWithdrawableBalanceProps) {
  const target = Math.max(0, Math.trunc(Number(amount) || 0));
  const [displayedAmount, setDisplayedAmount] = useState(target);
  const displayedAmountRef = useRef(target);
  const previousTargetRef = useRef(target);
  const previousAnimationRequestRef = useRef(animationRequestId);

  useEffect(() => {
    const previousTarget = previousTargetRef.current;
    const shouldCountUp = animationRequestId !== previousAnimationRequestRef.current;
    previousTargetRef.current = target;
    previousAnimationRequestRef.current = animationRequestId;
    if (target === previousTarget && !shouldCountUp) return;
    if (!shouldCountUp || target <= displayedAmountRef.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      displayedAmountRef.current = target;
      setDisplayedAmount(target);
      return;
    }

    const startAmount = displayedAmountRef.current;
    let frame = 0;
    const startTime = performance.now();
    const animate = (now: number) => {
      const progress = Math.min(1, (now - startTime) / 1800);
      const easedProgress = 1 - Math.pow(1 - progress, 3);
      const nextAmount = Math.floor(startAmount + (target - startAmount) * easedProgress);
      displayedAmountRef.current = nextAmount;
      setDisplayedAmount(nextAmount);
      if (progress < 1) {
        frame = window.requestAnimationFrame(animate);
      } else {
        displayedAmountRef.current = target;
        setDisplayedAmount(target);
      }
    };
    frame = window.requestAnimationFrame(animate);

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [target, animationRequestId]);

  return <>{formatCurrency(displayedAmount)}</>;
}

// Last-known shell (theme preset + logo) cached on every successful site-config
// load. The boot splash reads it synchronously so the first paint already
// wears the active theme instead of flashing the light-preset default while
// the session and config are still being restored.
interface BootShell {
  themePreset?: string;
  themeMode?: string;
  logoUrl?: string;
  brandName?: string;
  bg?: string;
}

const BOOT_SHELL_KEY = "rentdue_boot_shell";

function readBootShell(): BootShell | null {
  try {
    const raw = localStorage.getItem(BOOT_SHELL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const shell: BootShell = {};
    for (const key of ["themePreset", "themeMode", "logoUrl", "brandName", "bg"] as const) {
      if (typeof parsed[key] === "string" && parsed[key]) shell[key] = parsed[key];
    }
    return Object.keys(shell).length > 0 ? shell : null;
  } catch {
    return null;
  }
}

function writeBootShell(config: any) {
  try {
    const shell: BootShell = {};
    if (typeof config?.themePreset === "string" && config.themePreset) shell.themePreset = config.themePreset;
    if (typeof config?.themeMode === "string" && config.themeMode) shell.themeMode = config.themeMode;
    if (typeof config?.logoUrl === "string" && config.logoUrl) shell.logoUrl = config.logoUrl;
    if (typeof config?.brandName === "string" && config.brandName) shell.brandName = config.brandName;
    // Resolved background (already applied by the theme layout effect), so an
    // inline pre-React script can paint it before the first frame.
    const bg = getComputedStyle(document.documentElement).getPropertyValue("--theme-bg").trim();
    if (bg) shell.bg = bg;
    if (Object.keys(shell).length > 0) {
      localStorage.setItem(BOOT_SHELL_KEY, JSON.stringify(shell));
    }
  } catch {
    // caching must never break the app
  }
}

export default function App() {
  const reduceNavMotion = useReducedMotion();
  const { formatCurrency } = useCurrency();
  const [isAdminRoute, setIsAdminRoute] = useState(
    window.location.pathname.startsWith("/admin/access") || window.location.hash.startsWith("#/admin/access")
  );

  useEffect(() => {
    const handleUrlChange = () => {
      const isAdm = window.location.pathname.startsWith("/admin/access") || window.location.hash.startsWith("#/admin/access");
      setIsAdminRoute(isAdm);
      
      // Enforce session isolation
      if (isAdm) {
        // User sessions are HttpOnly cookies and are deliberately not copied
        // into localStorage. AdminView validates its own separate cookie.
      } else {
        // If entering user space, clear admin session
        localStorage.removeItem("hut8_admin_active");
      }
    };
    window.addEventListener("popstate", handleUrlChange);
    window.addEventListener("hashchange", handleUrlChange);
    
    // Initial check
    handleUrlChange();
    
    return () => {
      window.removeEventListener("popstate", handleUrlChange);
      window.removeEventListener("hashchange", handleUrlChange);
    };
  }, []);

  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [isRestoringSession, setIsRestoringSession] = useState(true);

  // The server owns the signed HttpOnly cookie. Restore the profile from it
  // before rendering the login screen, so a refresh is not treated as logout.
  useEffect(() => {
    if (isAdminRoute) {
      setIsRestoringSession(false);
      return;
    }

    let cancelled = false;
    setIsRestoringSession(true);
    fetch("/api/auth/session", {
      credentials: "same-origin",
      cache: "no-store"
    })
      .then(async (response) => {
        if (!response.ok) return null;
        return response.json();
      })
      .then((data) => {
        if (!cancelled && data?.authenticated && data.profile) {
          setUserProfile(data.profile);
        }
      })
      .catch((error) => {
        if (!cancelled) console.warn("Unable to restore the user session:", error);
      })
      .finally(() => {
        if (!cancelled) setIsRestoringSession(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isAdminRoute]);
  const [activeTab, setActiveTab] = useState<"dashboard" | "catalog" | "income" | "collection" | "history" | "referral" | "chat" | "account" | "guide" | "deposit" | "withdraw" | "alerts" | "vip" | "streaks">("dashboard");
  const [previousTab, setPreviousTab] = useState<"dashboard" | "catalog" | "income" | "collection" | "history" | "referral" | "chat" | "account" | "guide" | "deposit" | "withdraw" | "alerts" | "vip" | "streaks">("dashboard");
  const [navPreview, setNavPreview] = useState<MainNavKey | null>(null);
  const [navPressed, setNavPressed] = useState(false);
  const [navLabelsHidden, setNavLabelsHidden] = useState(false);
  const mainNavRef = useRef<HTMLElement | null>(null);
  const navGestureRef = useRef<{ pointerId: number; startX: number; index: number; didMove: boolean } | null>(null);
  const suppressNavClickRef = useRef(false);
  const navBubbleX = useMotionValue(0);
  const navBubbleAnimationRef = useRef<{ stop: () => void } | null>(null);
  const prevNavLabelsHiddenRef = useRef(navLabelsHidden);
  const navModeShiftUntilRef = useRef(0);
  const lastMainScrollTopRef = useRef(0);
  const [withdrawableCountUpId, setWithdrawableCountUpId] = useState(0);
  const [historyFilterRequest, setHistoryFilterRequest] = useState<string | null>(null);
  const [journeyStage, setJourneyStage] = useState<string | null>(null);
  const [referralView, setReferralView] = useState<"overview" | "team">("overview");
  const streaksReturn: "dashboard" = "dashboard";
  const [collectionReturn, setCollectionReturn] = useState<"dashboard" | "income">("dashboard");
  const [siteConfig, setSiteConfig] = useState<any>(null);
  // Synchronous boot seed: theme + logo from the last successful load so the
  // splash and first paint already match the active preset.
  const [bootShell] = useState<BootShell | null>(readBootShell);
  const themeSeed = useMemo(
    () => siteConfig ?? (bootShell ? { themePreset: bootShell.themePreset, themeMode: bootShell.themeMode } : null),
    [siteConfig, bootShell]
  );

  const navigateMainNav = (key: MainNavKey) => {
    if (key === "collection") setCollectionReturn("dashboard");
    if (key === "referral") setReferralView("overview");
    setActiveTab(key);
  };

  const positionNavBubble = (button: HTMLElement, immediate = false) => {
    const nav = mainNavRef.current;
    const bubble = nav?.querySelector<HTMLElement>(".user-app-nav-bubble");
    if (!nav || !bubble) return;
    const navRect = nav.getBoundingClientRect();
    const scaleX = navRect.width / nav.offsetWidth || 1;
    const buttonRect = button.getBoundingClientRect();
    const centerX = (buttonRect.left + buttonRect.width / 2 - navRect.left) / scaleX - nav.clientLeft;
    const nextX = centerX - bubble.offsetWidth / 2;
    navBubbleAnimationRef.current?.stop();
    if (immediate || reduceNavMotion) {
      navBubbleX.set(nextX);
      return;
    }
    navBubbleAnimationRef.current = animate(navBubbleX, nextX, {
      type: "tween",
      duration: 0.15,
      ease: [0.16, 1, 0.3, 1],
    });
  };

  const handleMainScroll = (event: React.UIEvent<HTMLElement>) => {
    const scroller = event.target;
    if (!(scroller instanceof HTMLElement) || scroller === event.currentTarget) return;
    const nextTop = Math.max(0, scroller.scrollTop);
    const previousTop = lastMainScrollTopRef.current;
    if (nextTop <= 4) setNavLabelsHidden(false);
    else if (nextTop > previousTop + 3) setNavLabelsHidden(true);
    else if (nextTop < previousTop - 3) setNavLabelsHidden(false);
    lastMainScrollTopRef.current = nextTop;
  };

  const navIndexAtX = (clientX: number) => {
    const buttons = Array.from(mainNavRef.current?.querySelectorAll<HTMLButtonElement>("[data-main-nav-item]") || []);
    const found = buttons.findIndex((button) => clientX <= button.getBoundingClientRect().right);
    return Math.max(0, Math.min(MAIN_NAV_KEYS.length - 1, found < 0 ? MAIN_NAV_KEYS.length - 1 : found));
  };

  const handleNavPointerDown = (event: React.PointerEvent<HTMLElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const target = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>("[data-main-nav-item]") : null;
    const index = target ? Number(target.dataset.navIndex) : -1;
    if (index < 0 || index >= MAIN_NAV_KEYS.length) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    navBubbleAnimationRef.current?.stop();
    positionNavBubble(target, true);
    navGestureRef.current = { pointerId: event.pointerId, startX: event.clientX, index, didMove: false };
    setNavPreview(MAIN_NAV_KEYS[index]);
    setNavPressed(true);
  };

  const handleNavPointerMove = (event: React.PointerEvent<HTMLElement>) => {
    const gesture = navGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (!gesture.didMove && Math.abs(event.clientX - gesture.startX) < 7) return;
    gesture.didMove = true;
    const index = navIndexAtX(event.clientX);
    gesture.index = index;
    const navRect = event.currentTarget.getBoundingClientRect();
    const nav = mainNavRef.current;
    const bubbleWidth = nav?.querySelector<HTMLElement>(".user-app-nav-bubble")?.offsetWidth || 44;
    const scaleX = nav ? navRect.width / nav.offsetWidth || 1 : 1;
    const pointerX = (event.clientX - navRect.left) / scaleX - (nav?.clientLeft || 0);
    navBubbleX.set(Math.max(0, Math.min((nav?.clientWidth || navRect.width) - bubbleWidth, pointerX - bubbleWidth / 2)));
    setNavPreview(MAIN_NAV_KEYS[index]);
  };

  const finishNavGesture = (event: React.PointerEvent<HTMLElement>, commit: boolean) => {
    const gesture = navGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (commit) {
      suppressNavClickRef.current = true;
      window.setTimeout(() => { suppressNavClickRef.current = false; }, 350);
      navigateMainNav(MAIN_NAV_KEYS[gesture.index]);
    }
    navGestureRef.current = null;
    setNavPreview(null);
    setNavPressed(false);
  };

  useEffect(() => {
    lastMainScrollTopRef.current = 0;
  }, [activeTab]);

  const activeMainNavKey = navPreview ?? mainNavKeyForTab(activeTab === "alerts" ? previousTab : activeTab);

  // The admin-set auth backdrop image also extends behind the farm home and my-chicks pages,
  // dimmed toward the theme background so page content stays readable.
  const userPageView = activeTab === "alerts" ? previousTab : activeTab;
  const farmBackgroundUrl = userPageView === "dashboard" || userPageView === "collection"
    ? fixGitHubImageUrl(String(siteConfig?.authBgImage || "").trim())
    : "";

  useEffect(() => {
    const nav = mainNavRef.current;
    if (!nav) return;
    const activeButton = activeMainNavKey
      ? nav.querySelector<HTMLButtonElement>(`[data-nav-index="${MAIN_NAV_KEYS.indexOf(activeMainNavKey)}"]`)
      : null;
    if (!activeButton || navPressed) return;
    const modeShift = prevNavLabelsHiddenRef.current !== navLabelsHidden;
    prevNavLabelsHiddenRef.current = navLabelsHidden;
    if (modeShift) {
      navModeShiftUntilRef.current = performance.now() + 180;
      navBubbleAnimationRef.current?.stop();
      if (!reduceNavMotion) {
        const activeIndex = MAIN_NAV_KEYS.indexOf(activeMainNavKey);
        const stopAt = navModeShiftUntilRef.current;
        const trackTransition = () => {
          if (!nav.isConnected || performance.now() >= stopAt) return;
          const trackedButton = nav.querySelector<HTMLButtonElement>(`[data-nav-index="${activeIndex}"]`);
          if (trackedButton) positionNavBubble(trackedButton, true);
          requestAnimationFrame(trackTransition);
        };
        requestAnimationFrame(trackTransition);
      } else {
        positionNavBubble(activeButton, true);
      }
      return;
    }
    positionNavBubble(activeButton);
  }, [activeMainNavKey, navPressed, navBubbleX, navLabelsHidden, reduceNavMotion, Boolean(userProfile)]);

  useEffect(() => {
    const measure = () => {
      const nav = mainNavRef.current;
      if (!nav) return;
      const index = MAIN_NAV_KEYS.indexOf(activeMainNavKey);
      const button = nav.querySelector<HTMLButtonElement>(`[data-nav-index="${index}"]`);
      if (button) positionNavBubble(button, true);
    };
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [activeMainNavKey]);

  // Refresh the cached shell whenever live config lands.
  useEffect(() => {
    if (siteConfig) writeBootShell(siteConfig);
  }, [siteConfig]);
  const [userNotifications, setUserNotifications] = useState<NotificationItem[]>([]);
  const [showWelcomeBonus, setShowWelcomeBonus] = useState(false);
  const [welcomeBonusAmount, setWelcomeBonusAmount] = useState(0);

  // Show the server-confirmed registration bonus once after the new account's first login.
  useEffect(() => {
    if (!userProfile?.id) {
      setShowWelcomeBonus(false);
      setWelcomeBonusAmount(0);
      return;
    }

    const welcomeKey = `pending_welcome_bonus_${userProfile.id}`;
    let pendingBonus: { amount?: number; issuedAt?: number } | null = null;
    try {
      const rawPendingBonus = sessionStorage.getItem(welcomeKey);
      pendingBonus = rawPendingBonus ? JSON.parse(rawPendingBonus) : null;
    } catch {
      pendingBonus = null;
    }

    const amount = Number(pendingBonus?.amount || 0);
    const issuedAt = Number(pendingBonus?.issuedAt || 0);
    const isFreshHandoff = issuedAt > 0 && Date.now() - issuedAt <= 15 * 60 * 1000;
    if (amount <= 0 || !isFreshHandoff) {
      try { sessionStorage.removeItem(welcomeKey); } catch { /* storage is best-effort */ }
      setShowWelcomeBonus(false);
      setWelcomeBonusAmount(0);
    } else {
      setWelcomeBonusAmount(amount);
      setShowWelcomeBonus(true);
    }
  }, [userProfile?.id]);

  useEffect(() => {
    if (showWelcomeBonus) {
      confetti({
        particleCount: 75,
        spread: 70,
        origin: { y: 0.6 }
      });
    }
  }, [showWelcomeBonus]);

  const handleCloseWelcomeModal = () => {
    if (userProfile?.id) {
      try { sessionStorage.removeItem(`pending_welcome_bonus_${userProfile.id}`); } catch { /* storage is best-effort */ }
    }
    setShowWelcomeBonus(false);
  };

  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/config/site", { signal: ctrl.signal })
      .then(r => r.json())
      .then(data => {
        if (!ctrl.signal.aborted && !data.error) {
          setSiteConfig(data);
        }
      })
      .catch(err => { if (err?.name !== "AbortError") console.error("Failed to fetch site config", err); });
    return () => ctrl.abort();
  }, []);

  // Hidden override fix: refetch siteConfig when admin saves (same tab via custom event + other tabs via storage) — throttled focus 60s
  useEffect(() => {
    const refresh = () => {
      if (document.hidden) return;
      const now = Date.now();
      if (now - lastFocusSiteFetch.current < 60000) return;
      lastFocusSiteFetch.current = now;
      fetch("/api/config/site")
        .then(r => r.json())
        .then(data => { if (!data.error) setSiteConfig(data); })
        .catch(() => {});
    };
    const onStorage = (e: StorageEvent) => { if (e.key === "siteConfigUpdatedAt") refresh(); };
    const onCustom = () => refresh();
    const onFocus = () => refresh();
    window.addEventListener("storage", onStorage);
    window.addEventListener("siteConfigUpdated", onCustom as unknown as EventListener);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("siteConfigUpdated", onCustom as unknown as EventListener);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  useEffect(() => {
    if (siteConfig?.brandName) {
      document.title = siteConfig.brandName;
    }
    if (siteConfig?.logoUrl) {
      let link = document.querySelector("link[rel*='icon']") as HTMLLinkElement;
      if (!link) {
        link = document.createElement('link');
        link.type = 'image/x-icon';
        link.rel = 'shortcut icon';
        document.getElementsByTagName('head')[0].appendChild(link);
      }
      const url = siteConfig.logoUrl.trim();
      const isSvg = url.toLowerCase().includes("<svg") || url.startsWith("<");
      if (isSvg) {
        link.href = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(url)));
      } else {
        link.href = url;
      }
    }
  }, [siteConfig]);

  useEffect(() => {
    if (activeTab !== "history" && !(activeTab === "alerts" && previousTab === "history")) {
      setHistoryFilterRequest(null);
    }
  }, [activeTab, previousTab]);

  useEffect(() => {
    if (activeTab !== "alerts") {
      setPreviousTab(activeTab as any);
    }
  }, [activeTab]);

  // Leaving the journey resets the deep link: coming back always lands on
  // the tier list, never a stale stage detail. The alerts overlay keeps the
  // underlying tab mounted, so focus survives a peek at alerts.
  const vipVisible = activeTab === "vip" || (activeTab === "alerts" && previousTab === "vip");
  useEffect(() => {
    if (!vipVisible) setJourneyStage(null);
  }, [vipVisible]);
  const [chatRoomDefault, setChatRoomDefault] = useState<"shared" | "admin" | "ai">("shared");
  const [preselectedGpuRent, setPreselectedGpuRent] = useState<SubscriptionItem | null>(null);
  
  // Data lists
  const [items, setItems] = useState<SubscriptionItem[]>([]);
  const [activeNodes, setActiveNodes] = useState<SubscribedNode[]>([]);
  const [systemStats, setSystemStats] = useState<SystemStats | undefined>(undefined);
  
  // 5-minute inactivity auto sign out for users
  const revokeUserSession = () => {
    void fetch("/api/auth/logout", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store"
    }).catch(() => undefined);
  };

  useEffect(() => {
    if (!userProfile || isAdminRoute) return;

    let timeoutId: ReturnType<typeof setTimeout>;
    let rafId: number | null = null;
    let ticking = false;

    const resetTimer = () => {
      clearTimeout(timeoutId);
      timeoutId = setTimeout(() => {
        revokeUserSession();
        setUserProfile(null);
        setActiveTab("dashboard");
        notify("info", "You have been signed out due to inactivity.");
      }, 5 * 60 * 1000); // 5 minutes
    };

    const throttledReset = () => {
      if (ticking) return;
      ticking = true;
      rafId = requestAnimationFrame(() => {
        ticking = false;
        resetTimer();
      });
    };

    const activityEvents = ["mousedown", "mousemove", "keypress", "scroll", "touchstart"];
    activityEvents.forEach((event) => {
      window.addEventListener(event, throttledReset);
    });

    resetTimer();

    return () => {
      clearTimeout(timeoutId);
      if (rafId !== null) cancelAnimationFrame(rafId);
      activityEvents.forEach((event) => {
        window.removeEventListener(event, throttledReset);
      });
    };
  }, [userProfile, isAdminRoute]);

  // Fetch lists and stats once user is active
  const abortRef = useRef<AbortController | null>(null);
  const lastFocusSiteFetch = useRef<number>(0);
  const _abortSignal = useAbortSignal(); void _abortSignal;

  const applyUserDataResults = useCallback((results: Record<string, unknown>) => {
    const setters: Record<string, (d: unknown) => void> = {
      items: (d) => setItems(d as SubscriptionItem[]),
      subs: (d) => setActiveNodes(sortRuns(d as SubscribedNode[])),
      stats: (d) => setSystemStats(d as SystemStats),
      notifs: (d) => setUserNotifications(d as NotificationItem[]),
    };
    for (const [k, v] of Object.entries(results)) {
      const setter = setters[k];
      if (setter && v !== undefined) setter(v);
    }
  }, []);

  const fetchUserDataAndCatalog = useCallback(async (phone: string) => {
    if (abortRef.current) abortRef.current.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const signal = ctrl.signal;
    if (document.hidden) return;
    try {
      const tasks: Array<(s: AbortSignal) => Promise<unknown>> = [
        (s) => fetchJsonWithSignal<SubscriptionItem[]>("/api/items", s),
        (s) => fetchJsonWithSignal<SubscribedNode[]>(`/api/subscriptions/${phone}`, s),
        (s) => fetchJsonWithSignal<SystemStats>("/api/system/stats", s),
        (s) => fetchJsonWithSignal<NotificationItem[]>(`/api/profile/notifications/${phone}`, s),
        (s) => fetchJsonWithSignal<UserProfile>(`/api/profile/${phone}`, s),
        (s) => fetchJsonWithSignal<unknown>("/api/config/site", s),
      ];
      const results = await Promise.allSettled(tasks.map((task) => task(signal)));
      if (signal.aborted) return;
      const [itemsResult, subsResult, statsResult, notifResult, profileResult, siteResult] = results;
      const userData: Record<string, unknown> = {};
      if (itemsResult.status === "fulfilled") userData.items = itemsResult.value;
      if (subsResult.status === "fulfilled") userData.subs = subsResult.value;
      if (statsResult.status === "fulfilled") userData.stats = statsResult.value;
      if (notifResult.status === "fulfilled") userData.notifs = notifResult.value;
      applyUserDataResults(userData);
      if (profileResult.status === "fulfilled" && profileResult.value) {
        setUserProfile(profileResult.value as UserProfile);
      }
      if (siteResult.status === "fulfilled" && siteResult.value && !(siteResult.value as { error?: unknown }).error) {
        setSiteConfig(siteResult.value);
      }
      const labels = ["catalog", "subscriptions", "system stats", "notifications", "profile", "site config"];
      results.forEach((result, index) => {
        if (result.status === "rejected" && (result.reason as Error)?.name !== "AbortError") {
          console.warn(`Could not sync ${labels[index]}:`, result.reason);
        }
      });
    } catch (e: unknown) {
      if ((e as Error)?.name === "AbortError") return;
      console.error("Failed to sync backend endpoints:", e);
    }
  }, [applyUserDataResults]);

  useEffect(() => {
    if (userProfile && !isAdminRoute) {
      void fetchUserDataAndCatalog(userProfile.id);
    }
    return () => { if (abortRef.current) abortRef.current.abort(); };
  }, [userProfile?.id, isAdminRoute, fetchUserDataAndCatalog]);

  useGatedInterval(() => {
    if (userProfile?.id && !isAdminRoute) void fetchUserDataAndCatalog(userProfile.id);
  }, 60000, { enabled: !!userProfile?.id && !isAdminRoute, visibilityGate: true, runOnVisible: true });

  const handleAuthSuccess = (profile: UserProfile) => {
    setUserProfile(profile);
  };

  const handleLogout = () => {
    if (userProfile?.id) {
      sessionStorage.removeItem(`pending_welcome_bonus_${userProfile.id}`);
    }
    setUserProfile(null);
    revokeUserSession();
    setActiveTab("dashboard");
  };

  const handleProfileChange = (newProfile: UserProfile) => {
    if ((Number(newProfile.withdrawableBalance) || 0) > (Number(userProfile?.withdrawableBalance) || 0)) {
      setWithdrawableCountUpId((current) => current + 1);
    }
    setUserProfile(newProfile);
  };

  // Callback on successful active subscription activation. State only —
  // Catalog shows the activation modal and the user continues deliberately.
  const handleSubscribeSuccess = (newSub: SubscribedNode, costAmt: number) => {
    if (userProfile) {
      const updatedProfile = {
        ...userProfile,
        points: Math.max(0, (userProfile.points || 0) - costAmt) + (Number(newSub.totalEarned) || 0),
        rechargeableBalance: Math.max(0, (Number(userProfile.rechargeableBalance) || 0) - costAmt),
        withdrawableBalance: (Number(userProfile.withdrawableBalance) || 0) + (Number(newSub.totalEarned) || 0),
      };
      setUserProfile(updatedProfile);
    }
    setActiveNodes((prev) => sortRuns([newSub, ...prev]));
    // Refresh system global counts
    fetch("/api/system/stats")
      .then((res) => res.json())
      .then(setSystemStats)
      .catch((e) => console.log(e));
  };

  const handleDepositSuccess = (newProfile: UserProfile) => {
    setUserProfile(newProfile);
  };

  const handleGpuSuccess = (newSub: any, CostAmount: number) => {
    setPreselectedGpuRent(null);
    setActiveNodes((prev) => sortRuns([newSub, ...prev]));
    // Refresh system stats
    handleManualStatsRefresh();
    // Redirect to Income tab
    setActiveTab("income");
  };

  // Callback on manual points claims harvesting succeed
  const handleClaimSuccess = (_pointsEarned: number, newBalance: number, subId: string, lastClaimedDate: string, status: "active" | "expired", newWithdrawableBalance?: number, daysFed?: number, deferRefresh = false) => {
    setWithdrawableCountUpId((current) => current + 1);
    setUserProfile((current) => current ? {
      ...current,
      points: Math.max(Number(current.points) || 0, Number(newBalance) || 0),
      withdrawableBalance: Math.max(Number(current.withdrawableBalance) || 0, Number(newWithdrawableBalance) || 0),
    } : current);
    // Keep the local run card in sync without refetching the full signed-in shell.
    setActiveNodes((prev) =>
      prev.map((n) =>
        n.id === subId
          ? {
              ...n,
              status,
              lastClaimedDate,
              daysFed: Number(daysFed ?? n.daysFed ?? 0),
              totalEarned: (n.totalEarned || 0) + _pointsEarned
            }
          : n
      )
    );
    // Refresh stats from server
    if (!deferRefresh) handleManualStatsRefresh();
  };

  // Refresh whole dashboard — consolidated to single fetchUserDataAndCatalog (already includes referrals+stats)
  const handleManualStatsRefresh = useCallback(async () => {
    if (userProfile) {
      await fetchUserDataAndCatalog(userProfile.id);
    }
  }, [userProfile, fetchUserDataAndCatalog]);

  const renderContent = () => {
    if (!isAdminRoute && isRestoringSession) {
      const splashConfig = siteConfig ?? (bootShell ? { logoUrl: bootShell.logoUrl, brandName: bootShell.brandName } : null);
      // Never show the fallback mark here: it flashes for a frame before the
      // real logo arrives. No known logo yet = empty stage, logo pops in.
      const splashLogoUrl = (splashConfig as any)?.logoUrl;
      return (
        <div
          role="status"
          aria-label="Loading"
          className="min-h-screen bg-[var(--theme-bg)] flex items-center justify-center"
        >
          {splashLogoUrl ? (
            <BrandLogo
              siteConfig={splashConfig}
              className="w-20 h-20 flex items-center justify-center shrink-0 splash-logo-pulse [&>img]:rounded-2xl"
            />
          ) : (
            <div className="w-20 h-20" aria-hidden="true" />
          )}
        </div>
      );
    }

    if (isAdminRoute) {
      return <AdminView />;
    }

    if (!userProfile) {
      return <AuthView onAuthSuccess={handleAuthSuccess} siteConfig={siteConfig} />;
    }

    return null; // main content rendered below
  };

  const isMainApp = !isAdminRoute && !isRestoringSession && !!userProfile;

  return (
    <ThemeProvider siteConfig={themeSeed}>
      {!isMainApp ? renderContent() : (
      <div className="user-app-viewport relative w-full bg-[var(--theme-bg)] text-[var(--theme-text)] font-sans selection:bg-blue-600/35 selection:text-white overflow-hidden flex items-center justify-center p-0 md:p-4">
      

      {/* Registration bonus handoff. */}
      <AnimatePresence>
        {showWelcomeBonus && (
          <div className="fixed inset-0 z-[200] flex items-center justify-center p-3 sm:p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/60 backdrop-blur-[2px]"
            />
            <motion.div
              initial={{ scale: 0.95, y: 8, opacity: 0 }}
              animate={{ scale: 1, y: 0, opacity: 1 }}
              exit={{ scale: 0.95, y: 8, opacity: 0 }}
              transition={{ type: "spring", duration: 0.5, bounce: 0.2 }}
              role="dialog"
              aria-modal="true"
              aria-labelledby="welcome-modal-title"
              className="liquid-glass-panel relative flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-[var(--theme-radius)] border border-white/10 text-[var(--theme-text)] shadow-2xl z-[210] font-[var(--theme-font-family)]"
            >
              <div className="absolute inset-x-0 top-0 h-36 bg-gradient-to-b from-[var(--theme-primary)]/20 to-transparent pointer-events-none" />

              <button
                type="button"
                onClick={handleCloseWelcomeModal}
                aria-label="Close welcome message"
                className="absolute right-3 top-3 z-20 flex h-9 w-9 items-center justify-center rounded-full border border-[var(--theme-card-border)] bg-[var(--theme-bg)]/90 text-[var(--theme-text)] opacity-70 transition-all hover:opacity-100 active:scale-95 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>

              <div className="relative flex flex-1 flex-col items-center justify-center gap-4 overflow-y-auto px-6 pb-6 pt-12 text-center sm:px-8">
                <BrandLogo
                  siteConfig={siteConfig}
                  className="relative z-10 h-16 w-16 shrink-0"
                />
                <div className="relative z-10 space-y-2">
                  <h3 id="welcome-modal-title" className="font-display text-2xl font-black tracking-tight">WELCOME</h3>
                  <p className="mx-auto max-w-xs text-sm leading-relaxed opacity-75">
                    A registration bonus of <span className="font-black text-[var(--theme-accent)]">UGX {welcomeBonusAmount.toLocaleString()}</span> has been added to your balance.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleCloseWelcomeModal}
                  className="relative z-10 mt-1 inline-flex min-h-11 items-center justify-center rounded-full bg-[var(--theme-primary)] px-5 py-3 text-sm font-sans font-black text-[var(--theme-on-primary)] transition-transform active:scale-[0.97] cursor-pointer"
                >
                  Continue
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Main application layout */}
      <div
        className="user-app-frame relative w-full max-w-xl md:max-w-3xl h-full md:h-[94vh] min-h-0 bg-[var(--theme-bg)] flex flex-col overflow-hidden z-10 font-[var(--theme-font-family)]"
        style={{
          fontFamily: "var(--theme-font-family), 'Plus Jakarta Sans', sans-serif",
          fontSize: "var(--theme-font-base)",
        }}
      >

        {/* Admin-set auth backdrop extended to farm home + my-chicks, sitting bare under the content (cards are opaque) */}
        {farmBackgroundUrl && (
          <div aria-hidden="true" className="user-farm-backdrop">
            <FarmBackdropImage src={farmBackgroundUrl} />
          </div>
        )}

        <header className="user-app-header z-40 shrink-0">
          <div className="user-app-brand">
            <button
              type="button"
              onClick={() => { setHistoryFilterRequest("all"); setActiveTab("history"); }}
              aria-label={`Open transaction history. My capital ${formatCurrency(Number(userProfile.rechargeableBalance) || 0)}`}
              className="user-app-capital appearance-none border-0 bg-transparent p-0 text-inherit text-left cursor-pointer transition-opacity hover:opacity-80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--theme-on-primary)]"
            >
              <span><Wallet className="h-3.5 w-3.5" aria-hidden="true" />My capital</span>
              <strong>{formatCurrency(Number(userProfile.rechargeableBalance) || 0)}</strong>
            </button>
          </div>
          <div className="user-app-header-actions">
            <button
              type="button"
              onClick={() => { setHistoryFilterRequest("all"); setActiveTab("history"); }}
              aria-label={`Open transaction history. Withdrawable balance ${formatCurrency(Number(userProfile.withdrawableBalance) || 0)}`}
              className="user-app-balance user-app-withdrawable-balance appearance-none border-0 bg-transparent p-0 text-inherit cursor-pointer transition-opacity hover:opacity-80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--theme-on-primary)]"
            >
              <span className="inline-flex items-center justify-end gap-1.5"><img src={cornIcon} alt="" aria-hidden="true" className="h-4 w-4 object-contain" />Withdrawable</span>
              <strong>
                <AnimatedWithdrawableBalance
                  amount={Number(userProfile.withdrawableBalance) || 0}
                  formatCurrency={formatCurrency}
                  animationRequestId={withdrawableCountUpId}
                />
              </strong>
            </button>
          </div>
        </header>

        {/* Main interactive tabs content view block */}
        <main onScrollCapture={handleMainScroll} className="user-app-main flex-1 relative min-h-0 flex flex-col isolate overflow-hidden"
              style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
          <AnimatePresence mode="wait" initial={false}>
            {(activeTab === "dashboard" || (activeTab === "alerts" && previousTab === "dashboard")) && (
              <motion.div
                key="dash"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.12 }}
                className="user-app-scroll w-full flex-1 min-h-0 overflow-y-auto overscroll-y-contain px-1.5 sm:px-2 py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                <DashboardView
                  isHomeActive={activeTab === "dashboard"}
                  navCompact={navLabelsHidden}
                  profile={userProfile}
                  activeNodes={activeNodes}
                  items={items}
                  siteConfig={siteConfig}
                  onSubscribeSuccess={handleSubscribeSuccess}
                  onProfileUpdate={handleProfileChange}
                  onNavigateToCollection={() => { setCollectionReturn("dashboard"); setActiveTab("collection"); }}
                  onNavigateToHistory={() => { setHistoryFilterRequest("all"); setActiveTab("history"); }}
                  onNavigateToAccount={() => setActiveTab("account")}
                  onNavigateToDeposit={() => setActiveTab("deposit")}
                  onNavigateToWithdraw={() => setActiveTab("withdraw")}
                  onSignOut={handleLogout}
                />
              </motion.div>
            )}

            {(activeTab === "catalog" || (activeTab === "alerts" && previousTab === "catalog")) && (
              <motion.div
                key="cat"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.12 }}
                className="user-app-scroll w-full flex-1 min-h-0 overflow-y-auto overscroll-y-contain px-1.5 sm:px-2 py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                <CatalogView
                  items={items}
                  userProfile={userProfile}
                  siteConfig={siteConfig}
                  activeSubscriptions={activeNodes}
                  onRentWithMmoney={(item) => {
                    setPreselectedGpuRent(item);
                    setActiveTab("deposit");
                  }}
                  onSubscribeSuccess={handleSubscribeSuccess}
                  onActivationContinue={() => setActiveTab("income")}
                  onNavigateToDeposit={() => setActiveTab("deposit")}
                />
              </motion.div>
            )}

            {(activeTab === "income" || (activeTab === "alerts" && previousTab === "income")) && (
              <motion.div
                key="inc"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.12 }}
                className="user-app-scroll w-full flex-1 min-h-0 overflow-y-auto overscroll-y-contain px-1.5 sm:px-2 py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                <IncomeView
                  profile={userProfile}
                  activeNodes={activeNodes}
                  items={items}
                  onNavigateToCatalog={() => setActiveTab("catalog")}
                  onNavigateToIncomeHistory={() => { setHistoryFilterRequest("yield"); setActiveTab("history"); }}
                  onNavigateToCollection={() => { setCollectionReturn("income"); setActiveTab("collection"); }}
                  onNavigateToHistory={() => { setHistoryFilterRequest("all"); setActiveTab("history"); }}
                  onCollectibleClaimed={() => { void handleManualStatsRefresh(); }}
                  onClaimSuccess={handleClaimSuccess}
                  onRenew={(item) => {
                    setPreselectedGpuRent(item);
                    setActiveTab("deposit");
                  }}
                />
              </motion.div>
            )}

            {(activeTab === "collection" || (activeTab === "alerts" && previousTab === "collection")) && (
              <motion.div
                key="coll"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.12 }}
                className="user-app-scroll w-full flex-1 min-h-0 overflow-y-auto overscroll-y-contain px-1.5 sm:px-2 py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                <CollectionView
                  phone={userProfile.id}
                  activeNodes={activeNodes}
                  products={items}
                  onClaimSuccess={handleClaimSuccess}
                  onRefresh={() => { void handleManualStatsRefresh(); }}
                  onBack={() => setActiveTab(collectionReturn)}
                  onClaimed={() => { void handleManualStatsRefresh(); }}
                  onNavigateToHistory={() => { setHistoryFilterRequest("all"); setActiveTab("history"); }}
                  siteConfig={siteConfig}
                />
              </motion.div>
            )}

            {(activeTab === "history" || (activeTab === "alerts" && previousTab === "history")) && (
              <motion.div
                key="hist"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.12 }}
                className="user-app-scroll w-full flex-1 min-h-0 h-full overflow-x-hidden overflow-y-auto overscroll-y-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
              <TransactionHistoryView phone={userProfile.id} siteConfig={siteConfig} initialFilter={historyFilterRequest || "all"} onBack={() => setActiveTab("dashboard")} />
              </motion.div>
            )}

            {(activeTab === "deposit" || (activeTab === "alerts" && previousTab === "deposit")) && (
              <motion.div
                key="dep"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.12 }}
                className="user-app-scroll w-full flex-1 min-h-0 overflow-y-auto overscroll-y-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                <DepositView
                  userProfile={userProfile}
                  items={items}
                  siteConfig={siteConfig}
                  onDepositSuccess={handleDepositSuccess}
                  onGpuSuccess={handleGpuSuccess}
                  onNavigateToHistory={() => { setHistoryFilterRequest("all"); setActiveTab("history"); }}
                  preselectedItem={preselectedGpuRent}
                />
              </motion.div>
            )}

            {(activeTab === "withdraw" || (activeTab === "alerts" && previousTab === "withdraw")) && (
              <motion.div
                key="wit"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.12 }}
                className="user-app-scroll w-full flex-1 min-h-0 overflow-y-auto overscroll-y-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                <WithdrawView
                  userProfile={userProfile}
                  siteConfig={siteConfig}
                  activeNodes={activeNodes}
                  onProfileUpdate={handleProfileChange}
                  onNavigateToHistory={() => { setHistoryFilterRequest("all"); setActiveTab("history"); }}
                />
              </motion.div>
            )}

            {(activeTab === "referral" || (activeTab === "alerts" && previousTab === "referral")) && (
              <motion.div
                key="ref"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.12 }}
                className="user-app-scroll w-full flex-1 min-h-0 overflow-y-auto overscroll-y-contain px-1.5 sm:px-2 py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                <ReferralView
                  userProfile={userProfile}
                  siteConfig={siteConfig}
                  initialView={referralView}
                  onProfileChange={handleProfileChange}
                />
              </motion.div>
            )}

            {(activeTab === "chat" || (activeTab === "alerts" && previousTab === "chat")) && (
              <motion.div
                key="chat"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.12 }}
                className="user-app-tab-pad w-full flex-1 flex flex-col min-h-0 h-full overflow-hidden"
              >
                <ChatView userProfile={userProfile} initialRoom={chatRoomDefault} canUpload={userProfile.phone === siteConfig?.adminPhone} brandName={siteConfig?.brandName} activeNodes={activeNodes} siteConfig={siteConfig} />
              </motion.div>
            )}

            {activeTab === "streaks" && (
              <motion.div
                key="streaks"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.12 }}
                className="user-app-tab-pad w-full flex-1 min-h-0 h-full flex flex-col overflow-hidden"
              >
                <StreaksPage phone={userProfile.id} userProfile={userProfile} siteConfig={siteConfig} onClaimSuccess={handleProfileChange} onBack={() => setActiveTab(streaksReturn)} onNavigateToWithdraw={() => setActiveTab("withdraw")} />
              </motion.div>
            )}

            {(activeTab === "vip" || (activeTab === "alerts" && previousTab === "vip")) && (              <motion.div
                key="vip"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.12 }}
                className="user-app-tab-pad w-full flex-1 min-h-0 h-full flex flex-col overflow-hidden"
              >
                <VipTasksPage phone={userProfile.id} siteConfig={siteConfig} userProfile={userProfile} onClaimSuccess={handleProfileChange} onBack={() => setActiveTab("dashboard")} focusStage={journeyStage} onNavigateToWithdraw={() => setActiveTab("withdraw")} />
              </motion.div>
            )}

            {(activeTab === "guide" || (activeTab === "alerts" && previousTab === "guide")) && (
              <motion.div
                key="guide"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.12 }}
                className="user-app-scroll w-full flex-1 min-h-0 overflow-y-auto overscroll-y-contain px-1.5 sm:px-2 py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                <GuideView
                  siteConfig={siteConfig}
                  onBack={() => setActiveTab("dashboard")}
                />
              </motion.div>
            )}

            {(activeTab === "account" || (activeTab === "alerts" && previousTab === "account")) && (
              <motion.div
                key="account"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.12 }}
                className="user-app-scroll w-full flex-1 min-h-0 overflow-y-auto overscroll-y-contain px-1.5 sm:px-2 py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                <BindAccountView
                  userProfile={userProfile!}
                  onProfileUpdate={handleProfileChange}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </main>

        {/* Alerts Bottom Sheet Overlay */}
        <AnimatePresence>
          {activeTab === "alerts" && (
            <div className="absolute inset-0 z-50 flex flex-col justify-end overflow-hidden">
              {/* Blur Backdrop */}
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 0.65 }}
                exit={{ opacity: 0 }}
                onClick={() => setActiveTab(previousTab)}
                className="absolute inset-0 bg-black/70 backdrop-blur-xs cursor-pointer"
              />
              {/* The Bottom Sheet Body */}
              <motion.div
                initial={{ y: "100%" }}
                animate={{ y: 0 }}
                exit={{ y: "100%" }}
                transition={{ type: "spring", damping: 25, stiffness: 220 }}
                className="liquid-glass-panel relative w-full h-[96vh] max-h-[96vh] border border-white/10 rounded-t-[var(--theme-radius)] flex flex-col overflow-hidden z-10 shadow-2xl"
              >
                {/* Drag Handle + Close */}
                <div className="flex items-center justify-center relative py-3 shrink-0">
                  <div className="w-10 h-1.5 bg-[var(--theme-card-border)] rounded-full" />
                  <button
                    onClick={() => setActiveTab(previousTab)}
                    className="absolute right-4 p-1.5 rounded-full btn-3d-secondary border border-[var(--theme-card-border)] text-[var(--theme-text)] cursor-pointer focus:outline-none"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto scrollbar-none pb-6">
                  <AlertsView
                    profile={userProfile!}
                    siteConfig={siteConfig}
                    initialNotifications={userNotifications}
                    onBack={() => setActiveTab(previousTab)}
                    onNotificationsChange={setUserNotifications}
                  />
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* Primary destinations: the farm, collections, wallet actions, and friends */}
          <motion.nav
            ref={mainNavRef}
            aria-label="Main navigation"
            className={`user-app-bottom-nav grid grid-cols-5 items-end shrink-0 z-40 select-none touch-pan-y ${navLabelsHidden ? "is-compact" : ""}`}
            animate={{ scale: navPressed && !reduceNavMotion ? 1.018 : 1 }}
            transition={reduceNavMotion ? { duration: 0.01 } : { type: "spring", stiffness: 560, damping: 36, mass: 0.65 }}
            onPointerDown={handleNavPointerDown}
            onPointerMove={handleNavPointerMove}
            onPointerUp={(event) => finishNavGesture(event, true)}
            onPointerCancel={(event) => finishNavGesture(event, false)}
          >
            <motion.span
              aria-hidden="true"
              className="user-app-nav-bubble pointer-events-none absolute left-0 top-2 z-0 h-11 w-11 rounded-[1.125rem]"
              style={{ x: navBubbleX, opacity: activeMainNavKey ? 1 : 0 }}
              animate={{ scale: navPressed && !reduceNavMotion ? 1.045 : 1 }}
              transition={reduceNavMotion ? { duration: 0.01 } : { duration: 0.1, ease: [0.16, 1, 0.3, 1] }}
            />
            <button
              type="button"
              data-main-nav-item
              data-nav-index="0"
              aria-label="The Farm"
              onClick={(event) => { if (suppressNavClickRef.current) { event.preventDefault(); event.stopPropagation(); suppressNavClickRef.current = false; return; } navigateMainNav("dashboard"); }}
              aria-current={activeTab === "dashboard" ? "page" : undefined}
              className={`user-app-nav-item relative isolate flex flex-col items-center gap-0 py-1 px-1 rounded-2xl border-0 transition-colors active:scale-[0.97] ${activeMainNavKey === "dashboard" ? "is-active" : ""}`}
            >
              <motion.span animate={{ y: 0, scale: navLabelsHidden ? (reduceNavMotion ? 1 : 0.94) : 1 }} transition={{ duration: reduceNavMotion ? 0.01 : 0.15, ease: [0.16, 1, 0.3, 1] }} className="user-app-nav-icon relative z-10 grid place-items-center w-11 h-11 origin-center">
                <img src={homeNavIcon} alt="" aria-hidden="true" className="h-11 w-11 object-contain" />
              </motion.span>
              <motion.span aria-hidden="true" animate={{ opacity: navLabelsHidden ? 0 : 0.78, height: navLabelsHidden && !reduceNavMotion ? 0 : "auto", y: navLabelsHidden && !reduceNavMotion ? 4 : 0, scale: navLabelsHidden && !reduceNavMotion ? 0.92 : 1 }} transition={{ duration: reduceNavMotion ? 0.01 : 0.18, ease: [0.16, 1, 0.3, 1] }} className="user-app-nav-label overflow-hidden whitespace-nowrap relative z-10 text-[9px] sm:text-[10px] font-sans font-black uppercase tracking-wide leading-none">The Farm</motion.span>
              
            </button>
            <button
              type="button"
              data-main-nav-item
              data-nav-index="1"
              aria-label="My chicks"
              onClick={(event) => { if (suppressNavClickRef.current) { event.preventDefault(); event.stopPropagation(); suppressNavClickRef.current = false; return; } navigateMainNav("collection"); }}
              aria-current={activeTab === "collection" ? "page" : undefined}
              className={`user-app-nav-item relative isolate flex flex-col items-center gap-0 py-1 px-1 rounded-2xl border-0 transition-colors active:scale-[0.97] ${activeMainNavKey === "collection" ? "is-active" : ""}`}
            >
              <motion.span animate={{ y: 0, scale: navLabelsHidden ? (reduceNavMotion ? 1 : 0.94) : 1 }} transition={{ duration: reduceNavMotion ? 0.01 : 0.15, ease: [0.16, 1, 0.3, 1] }} className="user-app-nav-icon relative z-10 grid place-items-center w-11 h-11 origin-center">
                <img src={tractorNavIcon} alt="" aria-hidden="true" className="h-11 w-11 object-contain" />
              </motion.span>
              <motion.span aria-hidden="true" animate={{ opacity: navLabelsHidden ? 0 : 0.78, height: navLabelsHidden && !reduceNavMotion ? 0 : "auto", y: navLabelsHidden && !reduceNavMotion ? 4 : 0, scale: navLabelsHidden && !reduceNavMotion ? 0.92 : 1 }} transition={{ duration: reduceNavMotion ? 0.01 : 0.18, ease: [0.16, 1, 0.3, 1] }} className="user-app-nav-label overflow-hidden whitespace-nowrap relative z-10 text-[9px] sm:text-[10px] font-sans font-black uppercase tracking-wide leading-none">My chicks</motion.span>
            </button>
            <button
              type="button"
              data-main-nav-item
              data-nav-index="2"
              aria-label="Top up"
              onClick={(event) => { if (suppressNavClickRef.current) { event.preventDefault(); event.stopPropagation(); suppressNavClickRef.current = false; return; } navigateMainNav("deposit"); }}
              aria-current={activeTab === "deposit" ? "page" : undefined}
              className={`user-app-nav-item relative isolate flex flex-col items-center gap-0 py-1 px-1 rounded-2xl border-0 transition-colors active:scale-[0.97] ${activeMainNavKey === "deposit" ? "is-active" : ""}`}
            >
              <motion.span animate={{ y: 0, scale: navLabelsHidden ? (reduceNavMotion ? 1 : 0.94) : 1 }} transition={{ duration: reduceNavMotion ? 0.01 : 0.15, ease: [0.16, 1, 0.3, 1] }} className="user-app-nav-icon relative z-10 grid h-11 w-11 place-items-center origin-center">
                <img src={depositNavIcon} alt="" aria-hidden="true" className="h-11 w-11 object-contain" />
              </motion.span>
              <motion.span aria-hidden="true" animate={{ opacity: navLabelsHidden ? 0 : 0.78, height: navLabelsHidden && !reduceNavMotion ? 0 : "auto", y: navLabelsHidden && !reduceNavMotion ? 4 : 0, scale: navLabelsHidden && !reduceNavMotion ? 0.92 : 1 }} transition={{ duration: reduceNavMotion ? 0.01 : 0.18, ease: [0.16, 1, 0.3, 1] }} className="user-app-nav-label overflow-hidden whitespace-nowrap relative z-10 text-[9px] sm:text-[10px] font-sans font-black uppercase tracking-wide leading-none">Top up</motion.span>
           
            </button>

            <button
              type="button"
              data-main-nav-item
              data-nav-index="3"
              aria-label="Withdraw"
              onClick={(event) => { if (suppressNavClickRef.current) { event.preventDefault(); event.stopPropagation(); suppressNavClickRef.current = false; return; } navigateMainNav("withdraw"); }}
              aria-current={activeTab === "withdraw" ? "page" : undefined}
              className={`user-app-nav-item relative isolate flex flex-col items-center gap-0 py-1 px-1 rounded-2xl border-0 transition-colors active:scale-[0.97] ${activeMainNavKey === "withdraw" ? "is-active" : ""}`}
            >
              <motion.span animate={{ y: 0, scale: navLabelsHidden ? (reduceNavMotion ? 1 : 0.94) : 1 }} transition={{ duration: reduceNavMotion ? 0.01 : 0.15, ease: [0.16, 1, 0.3, 1] }} className="user-app-nav-icon relative z-10 grid h-11 w-11 place-items-center origin-center">
                <img src={withdrawNavIcon} alt="" aria-hidden="true" className="h-11 w-11 object-contain" />
              </motion.span>
              <motion.span aria-hidden="true" animate={{ opacity: navLabelsHidden ? 0 : 0.78, height: navLabelsHidden && !reduceNavMotion ? 0 : "auto", y: navLabelsHidden && !reduceNavMotion ? 4 : 0, scale: navLabelsHidden && !reduceNavMotion ? 0.92 : 1 }} transition={{ duration: reduceNavMotion ? 0.01 : 0.18, ease: [0.16, 1, 0.3, 1] }} className="user-app-nav-label overflow-hidden whitespace-nowrap relative z-10 text-[9px] sm:text-[10px] font-sans font-black uppercase tracking-wide leading-none">Withdraw</motion.span>
              
            </button>

            <button
              type="button"
              data-main-nav-item
              data-nav-index="4"
              aria-label="Friends"
              onClick={(event) => { if (suppressNavClickRef.current) { event.preventDefault(); event.stopPropagation(); suppressNavClickRef.current = false; return; } navigateMainNav("referral"); }}
              aria-current={activeTab === "referral" ? "page" : undefined}
              className={`user-app-nav-item relative isolate flex flex-col items-center gap-0 py-1 px-1 rounded-2xl border-0 transition-colors active:scale-[0.97] ${activeMainNavKey === "referral" ? "is-active" : ""}`}
            >
              <motion.span animate={{ y: 0, scale: navLabelsHidden ? (reduceNavMotion ? 1 : 0.94) : 1 }} transition={{ duration: reduceNavMotion ? 0.01 : 0.15, ease: [0.16, 1, 0.3, 1] }} className="user-app-nav-icon relative z-10 grid place-items-center w-11 h-11 origin-center">
                <img src={inviteNavIcon} alt="" aria-hidden="true" className="h-11 w-11 object-contain" />
              </motion.span>
              <motion.span aria-hidden="true" animate={{ opacity: navLabelsHidden ? 0 : 0.78, height: navLabelsHidden && !reduceNavMotion ? 0 : "auto", y: navLabelsHidden && !reduceNavMotion ? 4 : 0, scale: navLabelsHidden && !reduceNavMotion ? 0.92 : 1 }} transition={{ duration: reduceNavMotion ? 0.01 : 0.18, ease: [0.16, 1, 0.3, 1] }} className="user-app-nav-label overflow-hidden whitespace-nowrap relative z-10 text-[9px] sm:text-[10px] font-sans font-black uppercase tracking-wide leading-none">Friends</motion.span>
            
            </button>
          </motion.nav>



      </div>
    </div>
      )}
    </ThemeProvider>
  );
}
