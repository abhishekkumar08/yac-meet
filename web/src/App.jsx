import { Navigate, Route, Routes, useParams } from "react-router-dom";
import { parseCode } from "@shared/codes.js";
import { Home } from "@/pages/Home.jsx";
import { Room } from "@/pages/Room.jsx";

function RoomRoute() {
  const { code } = useParams();
  const clean = parseCode(code);
  if (!clean) return <Room code={null} />;
  if (clean !== code) return <Navigate to={`/${clean}`} replace />;
  return <Room key={clean} code={clean} />;
}

export function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/:code" element={<RoomRoute />} />
    </Routes>
  );
}
