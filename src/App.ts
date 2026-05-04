import Home from "./pages/home.eze";

const routes = [
  { path: "/", component: Home },
];

export default function App() {
  const route = routes.find((item) => item.path === window.location.pathname);
  const Page = route?.component ?? Home;

  return Page();
}
