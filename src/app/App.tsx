import { effect } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { WarningDialog } from '../features/boost/WarningDialog';
import { Search } from '../features/search/Search';
import { StreetView } from '../features/streetview/StreetView';
import { Shortcuts } from '../features/shortcuts/Shortcuts';
import { CursorTip } from '../features/legend/CursorTip';
import { Toasts } from '../features/toasts/Toasts';
import { startedWithMap } from '../map/adopt';
import { breakpoint, isMobile, searchOpen, shortcutsOpen } from '../state/ui';
import { settings } from '../state/settings';
import { TooltipLayer } from '../ui/Tooltip';
import { Splash } from '../ui/brand/Splash';
import { NaviLayout } from '../features/navigation/NaviLayout';
import { startNavigationMap } from '../features/navigation/map';
import { naviActive } from '../state/navigation';
import { DesktopLayout } from './Desktop';
import { startKeyboard } from './keyboard';
import { MapView } from './MapView';
import { MobileLayout } from './Mobile';
import { walkActive } from '../state/walk';
import { WalkLayout } from '../features/walk/WalkLayout';
import './app.css';

// set before the first paint so CSS keyed on data-bp is right from the start
if (typeof document !== 'undefined') document.documentElement.dataset.bp = breakpoint.peek();

/** Hooks <html> attributes to state: breakpoint (for CSS), theme-color for the browser chrome. */
function useDocumentState() {
  useEffect(() => {
    const stops = [
      effect(() => void (document.documentElement.dataset.bp = breakpoint.value)),
      effect(() => {
        settings.value.theme;
        const apply = () => {
          const c = getComputedStyle(document.documentElement).getPropertyValue('--ink-0').trim();
          document.querySelector('meta[name="theme-color"]')?.setAttribute('content', c || '#0A0F18');
        };
        requestAnimationFrame(apply);
      }),
      startKeyboard(),
      startNavigationMap(),
    ];
    return () => stops.forEach((s) => s());
  }, []);
}

export function App() {
  useDocumentState();
  return (
    <div class={startedWithMap ? 'app app--enter' : 'app'}>
      <MapView />
      {/* walking and Navigation (the app, or a trip started in Karten) replace the Karten HUD */}
      {walkActive.value ? <WalkLayout /> : naviActive.value ? <NaviLayout /> : isMobile.value ? <MobileLayout /> : <DesktopLayout />}
      {searchOpen.value && !isMobile.value && !naviActive.value && <Search />}
      {shortcutsOpen.value && <Shortcuts />}
      <StreetView />
      <WarningDialog />
      <Toasts />
      <TooltipLayer />
      <CursorTip />
      <Splash />
    </div>
  );
}
