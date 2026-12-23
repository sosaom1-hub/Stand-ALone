/**
 * The one icon system: Lucide, drawn with createElementNS (never innerHTML), one stroke weight.
 * Only icons listed here are bundled — add a name when a screen needs it.
 */
import {
  Archive, ArrowDown, ArrowUp, BatteryCharging, Bell, Box, Cable, Camera, Check, ChevronDown, ChevronRight, ChevronUp, ChevronLeft, Download, CalendarClock,
  CircleHelp, Computer, Crosshair, Database, DoorClosed, Eye, EyeOff, Focus, HardDrive, Keyboard, Laptop,
  Layers, LayoutDashboard, LogOut, Map as MapIcon, Maximize, Minus, Monitor, Move, Network, Package, PanelLeft,
  Pencil, Phone, PhoneCall, Plus, Printer, Redo2, RotateCw, Router, ScanFace, Search, Server, Shield, Square,
  Sun, Moon, Star, Tag, Trash2, TriangleAlert, Tv, Undo2, Upload, Video, Wifi, X, Building2, Columns3, DoorOpen,
  Fingerprint, GripVertical, Hand, MousePointer2, Pentagon, PanelTop, RectangleHorizontal, Spline, Type,
  Table2, Warehouse, Image, ImageOff, SlidersHorizontal, ServerCog, Webcam, Cctv, Container, Minimize2,
  BrickWall, Ruler, Info, History, ArrowRight, Lock, User, Users, Building, Lamp, Gpu, Mouse, Smartphone, Disc, Mic, Tablet, RadioTower, Plane, Leaf, Sofa, Copy, QrCode, AirVent, Fan, Droplets, Zap, FireExtinguisher, Play, Wind, Thermometer, Wrench, FileText, CircleCheck, CircleDashed, Clock, ListChecks, Settings, Ellipsis, Mail, createElement, Menu,
  Truck, ClipboardSignature, CardSim, ClipboardCheck, IdCard, UserCog, Plug, AppWindow, ChartColumn,
} from "lucide";

type IconNode = typeof Server;

export const ICONS = {
  "archive": Archive, "arrow-down": ArrowDown, "arrow-up": ArrowUp, "battery-charging": BatteryCharging, "bell": Bell,
  "box": Box, "cable": Cable, "camera": Camera, "check": Check, "chevron-down": ChevronDown, "chevron-right": ChevronRight, "chevron-up": ChevronUp, "chevron-left": ChevronLeft, "download": Download, "calendar": CalendarClock,
  "help": CircleHelp, "computer": Computer, "crosshair": Crosshair, "database": Database, "door": DoorClosed, "eye": Eye,
  "eye-off": EyeOff, "focus": Focus, "hard-drive": HardDrive, "keyboard": Keyboard, "laptop": Laptop, "layers": Layers,
  "dashboard": LayoutDashboard, "log-out": LogOut, "map": MapIcon, "maximize": Maximize, "minus": Minus,
  "monitor": Monitor, "move": Move, "network": Network, "package": Package, "panel-left": PanelLeft, "pencil": Pencil,
  "phone": Phone, "phone-call": PhoneCall, "plus": Plus, "printer": Printer, "redo": Redo2, "rotate": RotateCw,
  "router": Router, "scan-face": ScanFace, "search": Search, "server": Server, "shield": Shield, "square": Square,
  "sun": Sun, "moon": Moon, "star": Star, "tag": Tag, "trash": Trash2, "alert": TriangleAlert, "tv": Tv, "undo": Undo2,
  "upload": Upload, "video": Video, "wifi": Wifi, "x": X,
  "building": Building2, "columns": Columns3, "door-open": DoorOpen, "fingerprint": Fingerprint, "grip": GripVertical, "hand": Hand, "pointer": MousePointer2, "pentagon": Pentagon, "window": PanelTop, "rect": RectangleHorizontal, "spline": Spline, "type": Type, "table": Table2, "warehouse": Warehouse, "image": Image, "image-off": ImageOff, "sliders": SlidersHorizontal, "server-cog": ServerCog, "webcam": Webcam, "cctv": Cctv, "container": Container, "minimize": Minimize2, "brick-wall": BrickWall, "ruler": Ruler, "info": Info, "history": History, "arrow-right": ArrowRight, "lock": Lock, "user": User, "users": Users, "building-1": Building, "lamp": Lamp, "qr-code": QrCode,
  "gpu": Gpu, "mouse": Mouse, "smartphone": Smartphone, "disc": Disc, "mic": Mic, "tablet": Tablet,
  "radio-tower": RadioTower, "plane": Plane, "leaf": Leaf, "sofa": Sofa, "copy": Copy,
  "air-vent": AirVent, "fan": Fan, "droplets": Droplets, "zap": Zap, "fire-extinguisher": FireExtinguisher,
  "play": Play, "wind": Wind, "thermometer": Thermometer, "wrench": Wrench,
  "file": FileText, "circle-check": CircleCheck, "circle-dashed": CircleDashed, "clock": Clock, "list-checks": ListChecks, "settings": Settings, "ellipsis": Ellipsis, "mail": Mail, "menu": Menu,
  "truck": Truck, "clipboard-signature": ClipboardSignature, "sim-card": CardSim, "clipboard-check": ClipboardCheck,
  "id-card": IdCard, "user-cog": UserCog, "plug": Plug, "app-window": AppWindow, "chart-column": ChartColumn,
} satisfies Record<string, IconNode>;

export type IconName = keyof typeof ICONS;

export function icon(name: IconName, opts: { size?: number; label?: string; className?: string } = {}): SVGSVGElement {
  const size = String(opts.size ?? 16);
  const svg = createElement(ICONS[name], {
    width: size, height: size, "stroke-width": "1.75", class: "i" + (opts.className ? " " + opts.className : ""),
  }) as SVGSVGElement;
  if (opts.label) {
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", opts.label);
  } else {
    svg.setAttribute("aria-hidden", "true");
  }
  return svg;
}
