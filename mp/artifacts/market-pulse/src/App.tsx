import { Switch, Route, Router as WouterRouter } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import Home from "@/pages/Home";
import Gold from "@/pages/Gold";
import Spx from "@/pages/Spx";
import Journal from "@/pages/Journal";
import Decisions from "@/pages/Decisions";
import SystemHealth from "@/pages/SystemHealth";
import Nasdaq from "@/pages/Nasdaq";
import OptionsLab from "@/pages/OptionsLab";
import Leadership from "@/pages/Leadership";
import Gamma from "@/pages/Gamma";
import Calendar from "@/pages/Calendar";
import OptionsFlow from "@/pages/OptionsFlow";
import Settings from "@/pages/Settings";

const queryClient = new QueryClient();

function Router() {
  return (
    <Switch>
      <Route path="/" component={Home} />
      <Route path="/intelligence" component={Home} />
      <Route path="/nasdaq" component={Nasdaq} />
      <Route path="/spx" component={Spx} />
      <Route path="/orderflow" component={Spx} />
      <Route path="/auction" component={Home} />
      <Route path="/gold" component={Gold} />
      <Route path="/options-lab" component={OptionsLab} />
      <Route path="/options-flow" component={OptionsFlow} />
      <Route path="/leadership" component={Leadership} />
      <Route path="/internals" component={Leadership} />
      <Route path="/breadth" component={Leadership} />
      <Route path="/cross-asset" component={Leadership} />
      <Route path="/gamma" component={Gamma} />
      <Route path="/calendar" component={Calendar} />
      <Route path="/settings" component={Settings} />
      <Route path="/decisions" component={Decisions} />
      <Route path="/health" component={SystemHealth} />
      <Route path="/data-center" component={SystemHealth} />
      <Route path="/journal" component={Journal} />
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        {__DEMO_API__ && (
          <div
            role="status"
            className="border-b border-amber-700/50 bg-amber-950 px-3 py-1 text-center text-xs text-amber-200"
          >
            DEMO MODE — simulated data, not live market information · وضع تجريبي — بيانات محاكاة
          </div>
        )}
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
          <Router />
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
