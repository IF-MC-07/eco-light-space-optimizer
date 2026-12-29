"use client";
import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useParams } from 'next/navigation';
import { Button } from '../../ui/Button';
import { 
  ChevronDown, Move, Eye, Trash2, 
  MousePointer2, Info, History, Plus, Database, Pencil 
} from 'lucide-react';
import { useZone } from '../../../features/zone/hooks/useZone';
import { fabric } from 'fabric';
import { formatDistanceToNow } from 'date-fns';
import { useMe } from '../../../features/auth/hooks';
import { serverAPI } from '../../../lib/api';
import { AlertDialog } from '../../ui/AlertDialog';

export default function ZoneConfiguration() {
  const params = useParams();
  const deviceId = params?.deviceId;
  const { data: userData } = useMe();
  const role = userData?.user?.role;
  const isAdmin = role === 'admin';

  const [selectedCameraId, setSelectedCameraId] = useState<string>(() => {
    if (typeof deviceId === 'string') {
      return deviceId;
    }
    return "";
  });
  const [cameras, setCameras] = useState<Array<{
    camera_id: string;
    name?: string;
    room_id: string;
    ip_address: string;
    resolution: string;
    status: string;
  }>>([]);

  const [rooms, setRooms] = useState<Array<{
    room_id: string;
    room_name: string;
    location: string;
    status: string;
  }>>([]);

  const [selectedRoomId, setSelectedRoomId] = useState<string>('');

  useEffect(() => {
    serverAPI.get('/rooms')
      .then(res => {
        const data = res.data;
        if (data.success) {
          setRooms(data.data);
          if (data.data.length > 0 && !selectedRoomId) {
            setSelectedRoomId(data.data[0].room_id);
          }
        }
      })
      .catch(err => console.error('Failed to load rooms:', err));
  }, []);

  useEffect(() => {
    if (!selectedRoomId) return;
      
    serverAPI.get(`/cameras?room_id=${selectedRoomId}`)
      .then(res => {
        const data = res.data;
        if (data.success) {
          setCameras(data.data);
          if (data.data.length > 0) {
            setSelectedCameraId(data.data[0].camera_id);
          } else {
            setSelectedCameraId('');
          }
        }
      })
      .catch(err => console.error('Failed to load cameras:', err));
  }, [selectedRoomId]);

  const [mode, setMode] = useState<'draw' | 'edit' | 'preview'>('edit');
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [canvasSizeTick, setCanvasSizeTick] = useState(0);
  const isReadOnly = !isDesktop;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const update = () => setIsDesktop(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (isReadOnly && mode === 'draw') {
      setMode('edit');
    }
  }, [isReadOnly, mode]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fabricRef = useRef<fabric.Canvas | null>(null);
  const fabricModuleRef = useRef<typeof import('fabric') | null>(null);
  const [fabricLoaded, setFabricLoaded] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const isDrawing = useRef(false);
  const originX = useRef(0);
  const originY = useRef(0);
  const tempRect = useRef<fabric.Rect | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const [timeAgo, setTimeAgo] = useState('Not saved yet');
  const [deleteAlertOpen, setDeleteAlertOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<string | 'all' | null>(null);

  const {
    zonas,
    selectedId,
    isSaving,
    lastSaved,
    addZona,
    updateZona,
    deleteZone,
    selectZona,
    clearAll,
    saveAll
  } = useZone(selectedCameraId);

  // Load fabric client-side and initialize the canvas only in the browser
  useEffect(() => {
    let isMounted = true;

    if (fabricModuleRef.current) {
      setFabricLoaded(true);
      return;
    }

    import('fabric')
      .then((fabricModule) => {
        if (!isMounted) return;
        fabricModuleRef.current = fabricModule;
        setFabricLoaded(true);
      })
      .catch((error) => {
        console.error('Failed to load fabric in browser:', error);
      });

    return () => {
      isMounted = false;
    };
  }, []);

  // Track selectedId without triggering re-renders
  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  // Initializing Fabric Canvas
  useEffect(() => {
    if (!fabricLoaded || !canvasRef.current || !containerRef.current) return;

    const fabric = fabricModuleRef.current?.fabric;
    if (!fabric) return;

    // We set dimensions based on the exact container box (aspect-video / 16:9)
    const containerWidth = containerRef.current.clientWidth;
    const containerHeight = containerRef.current.clientHeight || (containerWidth * 9) / 16;

    const canvas = new fabric.Canvas(canvasRef.current, {
      width: containerWidth,
      height: containerHeight,
      selection: false
    });
    
    fabricRef.current = canvas;

    const handleResize = () => {
      if (!containerRef.current || !fabricRef.current) return;
      const newWidth = containerRef.current.clientWidth;
      const newHeight = containerRef.current.clientHeight || (newWidth * 9) / 16;
      if (newWidth <= 0 || newHeight <= 0) return;
      fabricRef.current.setWidth(newWidth);
      fabricRef.current.setHeight(newHeight);
      fabricRef.current.renderAll();
      setCanvasSizeTick((t) => t + 1);
    };

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
    if (resizeObserver && containerRef.current) {
      resizeObserver.observe(containerRef.current);
    }

    window.addEventListener('resize', handleResize);

    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener('resize', handleResize);
      canvas?.dispose();
    };
  }, [fabricLoaded, selectedCameraId]);

  // Sync state to Canvas
  useEffect(() => {
    if (!fabricLoaded || !fabricRef.current) return;
    const fabric = fabricModuleRef.current?.fabric;
    if (!fabric) return;

    const canvas = fabricRef.current;
    
    // Clear old rects/texts
    canvas.clear();

    const cw = canvas.getWidth();
    const ch = canvas.getHeight();

    zonas.forEach(z => {
      const pixelLeft   = z.x1_pct * cw;
      const pixelTop    = z.y1_pct * ch;
      const pixelWidth  = (z.x2_pct - z.x1_pct) * cw;
      const pixelHeight = (z.y2_pct - z.y1_pct) * ch;

      const rect = new fabric.Rect({
        left: pixelLeft,
        top: pixelTop,
        width: pixelWidth,
        height: pixelHeight,
        fill: `${z.color}33`, // 20% opacity hex
        stroke: z.color,
        strokeWidth: 2,
        strokeDashArray: [5, 5],
        cornerColor: z.color,
        cornerSize: 8,
        transparentCorners: false,
        selectable: mode === 'edit' && !isReadOnly,
        evented: mode === 'edit' && !isReadOnly,
        lockRotation: true,
        skewX: z.skew_x || 0,
        skewY: z.skew_y || 0,
        data: { id: z.zone_id }
      });

      canvas.add(rect);

      // Add label
      const text = new fabric.Text(`${z.zone_name} | x:${Math.round(z.x1_pct * 1920)}, y:${Math.round(z.y1_pct * 1080)}${mode==='preview'?' | People: ?':''}`, {
        left: z.x1_pct * cw,
        top: (z.y1_pct * ch) - 20,
        fontSize: 12,
        backgroundColor: z.color,
        fill: '#fff',
        selectable: false,
        evented: false
      });
      canvas.add(text);
    });

    canvas.renderAll();

    // Restore active object after recreation so dragging doesn't lose selection
    if (mode === 'edit' && !isReadOnly && selectedIdRef.current !== null) {
       const activeObj = canvas.getObjects('rect').find(o => o.data?.id === selectedIdRef.current);
       if (activeObj) {
          canvas.setActiveObject(activeObj);
          canvas.renderAll();
       }
    }
  }, [zonas, mode, selectedCameraId, canvasSizeTick, isReadOnly, fabricLoaded]);

  // Handle Mouse Events for Drawing and Selecting
  useEffect(() => {
    if (!fabricLoaded || !fabricRef.current) return;
    const fabric = fabricModuleRef.current?.fabric;
    if (!fabric) return;

    const canvas = fabricRef.current;

    canvas.off('mouse:down');
    canvas.off('mouse:move');
    canvas.off('mouse:up');
    canvas.off('object:modified');
    canvas.off('selection:created');
    canvas.off('selection:updated');
    canvas.off('selection:cleared');

    if (isReadOnly) {
      canvas.defaultCursor = 'default';
      canvas.discardActiveObject();
      return;
    }

    if (mode === 'draw') {
      canvas.defaultCursor = 'crosshair';
      canvas.on('mouse:down', (o) => {
        isDrawing.current = true;
        const pointer = canvas.getPointer(o.e);
        originX.current = pointer.x;
        originY.current = pointer.y;

        tempRect.current = new fabric.Rect({
          left: originX.current,
          top: originY.current,
          width: 0,
          height: 0,
          fill: 'rgba(76, 175, 80, 0.2)',
          stroke: '#4CAF50',
          strokeWidth: 2,
          strokeDashArray: [5, 5],
          selectable: false
        });
        canvas.add(tempRect.current);
      });

      canvas.on('mouse:move', (o) => {
        if (!isDrawing.current || !tempRect.current) return;
        const pointer = canvas.getPointer(o.e);

        if (o.e.altKey) {
          tempRect.current.set({ 
            skewX: (pointer.x - originX.current) / 10,
            skewY: (pointer.y - originY.current) / 10 
          });
        } else {
          if (originX.current > pointer.x) {
            tempRect.current.set({ left: pointer.x });
          }
          if (originY.current > pointer.y) {
            tempRect.current.set({ top: pointer.y });
          }
          tempRect.current.set({ width: Math.abs(originX.current - pointer.x) });
          tempRect.current.set({ height: Math.abs(originY.current - pointer.y) });
        }
        canvas.renderAll();
      });

      canvas.on('mouse:up', () => {
        isDrawing.current = false;
        if (tempRect.current) {
          const cw = canvas.getWidth();
          const ch = canvas.getHeight();
          const left = tempRect.current.left || 0;
          const top = tempRect.current.top || 0;
          const scaleX = tempRect.current.scaleX ?? 1;
          const scaleY = tempRect.current.scaleY ?? 1;
          const width = (tempRect.current.width || 0) * scaleX;
          const height = (tempRect.current.height || 0) * scaleY;

          const clamp = (val: number) => Math.min(1, Math.max(0, val));

          // Only add if it's large enough
          if (width > 10 && height > 10) {
            addZona({
              zone_name: `Zone ${zonas.length + 1}`,
              x1_pct: clamp(left / cw),
              y1_pct: clamp(top / ch),
              x2_pct: clamp((left + width) / cw),
              y2_pct: clamp((top + height) / ch),
              skew_x: tempRect.current.skewX ?? 0,
              skew_y: tempRect.current.skewY ?? 0,
              color: '#4CAF50'
            });
          }
          canvas.remove(tempRect.current);
          tempRect.current = null;
        }
        setMode('edit'); // switch back to edit mode automatically
      });
    } else if (mode === 'edit') {
      canvas.defaultCursor = 'default';
      
      const handleSelection = (e: any) => {
        const selectedObj = e.selected?.[0];
        if (selectedObj && selectedObj.data?.id) {
          selectZona(selectedObj.data.id);
        }
      };

      canvas.on('selection:created', handleSelection);
      canvas.on('selection:updated', handleSelection);
      canvas.on('selection:cleared', () => selectZona(null)); // -1 or null

      canvas.on('object:modified', (e) => {
        const obj = e.target;
        if (!obj || !obj.data?.id) return;
        
        const cw = canvas.getWidth();
        const ch = canvas.getHeight();
        
        const scaleX = obj.scaleX || 1;
        const scaleY = obj.scaleY || 1;
        const left = obj.left || 0;
        const top = obj.top || 0;
        const width = (obj.width || 0) * scaleX;
        const height = (obj.height || 0) * scaleY;

        const clamp = (val: number) => Math.min(1, Math.max(0, val));

        updateZona(obj.data.id, {
          x1_pct: clamp(left / cw),
          y1_pct: clamp(top / ch),
          x2_pct: clamp((left + width) / cw),
          y2_pct: clamp((top + height) / ch),
          skew_x: obj.skewX ?? 0,
          skew_y: obj.skewY ?? 0
        });

        // reset scale so resizing works predictably next time
        obj.set({ width: width, height: height, scaleX: 1, scaleY: 1 });
      });
    } else {
      canvas.defaultCursor = 'default';
      canvas.discardActiveObject();
    }

  }, [mode, isReadOnly, addZona, selectZona, updateZona, zonas.length]);

  // Handle Last Saved Time
  useEffect(() => {
    const interval = setInterval(() => {
      if (lastSaved) {
        setTimeAgo(`Last modified: ${formatDistanceToNow(lastSaved, { addSuffix: true })}`);
      }
    }, 30000);
    return () => clearInterval(interval);
  }, [lastSaved]);

  const abs = Math.abs;

  const handleClearAll = () => {
    setDeleteTarget('all');
    setDeleteAlertOpen(true);
  };

  const selectedZoneData = zonas.find(z => z.zone_id === selectedId);

  return (
    <>
      <div className="max-w-[1400px] mx-auto w-full pb-10 mt-5 xl:mt-10">
        {/* Read-only notice below 1024px */}
        {isReadOnly && (
          <div className="mb-6 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <Info size={18} className="mt-0.5 shrink-0 text-amber-600" />
            <div>
              <p className="font-bold">Read-only mode</p>
              <p className="text-xs sm:text-sm text-amber-800 mt-0.5">
                Zone editing is disabled on screens narrower than 1024px. Please open this page on a desktop to draw, move, delete, or save zones.
              </p>
            </div>
          </div>
        )}

        {/* Header & Controls */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between mb-6 xl:mb-8 gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-[28px] font-heading font-extrabold text-neutral-900 mb-2 leading-tight xl:leading-none">
              Detection Zone Configuration
            </h1>
            <div className="flex flex-wrap items-center gap-3 sm:gap-4">
              <div className="flex items-center gap-1.5 px-3 py-1 bg-[#E8F5E9] text-primary rounded-full text-xs font-bold shadow-sm">
                <div className="w-2 h-2 rounded-full bg-primary animate-pulse"></div>
                Live Preview
              </div>
              <span className="text-secondary text-sm font-medium">Res: 1920x1080</span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-3 w-full xl:w-auto">
             <div className="relative group w-full sm:w-auto bg-white/80 backdrop-blur-sm border border-neutral-border/80 rounded-xl px-4 py-2.5 min-h-[44px] xl:min-h-0 flex items-center gap-3 cursor-pointer hover:border-primary/40 hover:bg-white transition-all shadow-sm focus-within:ring-4 focus-within:ring-primary/10">
               <div className="absolute inset-0 bg-gradient-to-r from-primary/5 to-transparent rounded-xl opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none"></div>
               <select
                 className="relative z-10 w-full text-sm font-bold text-secondary-dark leading-none outline-none appearance-none bg-transparent cursor-pointer pr-6"
                 value={selectedRoomId}
                 onChange={(e) => {
                   setSelectedRoomId(e.target.value);
                   // Reset camera selection when room changes
                   setSelectedCameraId('');
                 }}
               >
                 {rooms.length === 0 ? (
                   <option value="">Loading rooms...</option>
                 ) : (
                   rooms.map(room => (
                     <option key={room.room_id} value={room.room_id}>
                       {room.room_name}
                     </option>
                   ))
                 )}
               </select>
               <ChevronDown size={14} className="text-secondary-light absolute right-4 group-hover:text-primary transition-colors pointer-events-none" />
             </div>
             
             <div className="relative group w-full sm:w-auto bg-white/80 backdrop-blur-sm border border-neutral-border/80 rounded-xl px-4 py-2.5 min-h-[44px] xl:min-h-0 flex items-center gap-3 cursor-pointer hover:border-primary/40 hover:bg-white transition-all shadow-sm focus-within:ring-4 focus-within:ring-primary/10">
               <div className="absolute inset-0 bg-gradient-to-r from-primary/5 to-transparent rounded-xl opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none"></div>
               <select 
                 className="relative z-10 w-full text-sm font-bold text-secondary-dark leading-none outline-none appearance-none bg-transparent cursor-pointer pr-6"
                 value={selectedCameraId}
                 onChange={(e) => setSelectedCameraId(e.target.value)}
               >
                 {cameras.length === 0 ? (
                   <option value="">Loading cameras...</option>
                 ) : (
                   cameras.map(cam => (
                     <option key={cam.camera_id} value={cam.camera_id}>
                       {cam.name || cam.camera_id} — {cam.ip_address}
                     </option>
                   ))
                 )}
               </select>
               <ChevronDown size={14} className="text-secondary-light absolute right-4 group-hover:text-primary transition-colors pointer-events-none" />
             </div>
          </div>
        </div>

        {/* Main Workspace Layout */}
        <div className="grid grid-cols-1 xl:grid-cols-4 gap-6 xl:gap-8">
          
          {/* Left Column (Image Area & Toolbars) - 3 Columns */}
          <div className="xl:col-span-3 flex flex-col min-w-0">
            
            {/* Toolbar */}
            <div className="flex flex-wrap justify-between items-center gap-3 mb-4">
              <div className="flex flex-wrap items-center bg-[#E2E8F0]/30 p-1 rounded-lg gap-1 xl:gap-0">
                <button 
                  type="button"
                  disabled={isReadOnly}
                  onClick={() => setMode('draw')}
                  className={`flex items-center gap-2.5 px-3 sm:px-4 py-2 min-h-[44px] xl:min-h-0 rounded-md shadow-[0_1px_3px_rgba(0,0,0,0.05)] text-xs sm:text-sm font-bold border-transparent transition-all disabled:opacity-50 disabled:cursor-not-allowed ${mode === 'draw' ? 'bg-white text-primary' : 'text-secondary hover:text-secondary-dark'}`}
                >
                  <div className="flex items-center justify-center">
                     <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>
                  </div>
                  Draw Zone
                </button>
                <button 
                  type="button"
                  disabled={isReadOnly}
                  onClick={() => setMode('edit')}
                  className={`flex items-center gap-2.5 px-3 sm:px-5 py-2 min-h-[44px] xl:min-h-0 text-xs sm:text-sm font-bold rounded-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${mode === 'edit' ? 'bg-white text-primary shadow-[0_1px_3px_rgba(0,0,0,0.05)]' : 'text-secondary hover:text-secondary-dark'}`}
                >
                  <Move size={16} /> Move / Edit
                </button>
                <button 
                  type="button"
                  onClick={() => setMode('preview')}
                  className={`flex items-center gap-2.5 px-3 sm:px-5 py-2 min-h-[44px] xl:min-h-0 text-xs sm:text-sm font-bold rounded-md transition-colors ${mode === 'preview' ? 'bg-white text-primary shadow-[0_1px_3px_rgba(0,0,0,0.05)]' : 'text-secondary hover:text-secondary-dark'}`}
                >
                  <Eye size={16} /> Inference Preview
                </button>
              </div>

              <button 
                type="button"
                disabled={isReadOnly}
                onClick={handleClearAll}
                className="flex items-center gap-2 text-tertiary px-4 py-2 min-h-[44px] xl:min-h-0 text-sm font-bold hover:bg-red-50 rounded-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Trash2 size={16} /> Delete All
              </button>
            </div>

            {/* Canvas / Image Area */}
            <div ref={containerRef} className="relative w-full aspect-video bg-[#0F172A] rounded-2xl overflow-hidden shadow-elevated border border-neutral-border border-opacity-50">
               {/* Stream Background */}
               {selectedCameraId ? (
                 <img 
                   key={selectedCameraId}
                   src={`${process.env.NEXT_PUBLIC_CAMERA_BASE_URL}/kamera/${selectedCameraId}/stream`}
                   className="absolute inset-0 w-full h-full object-fill pointer-events-none"
                   alt="Camera Stream"
                 />
               ) : (
                 <div className="absolute inset-0 w-full h-full flex flex-col items-center justify-center bg-neutral-900 text-white/60">
                   <Info size={32} className="mb-2 opacity-50" />
                   <span className="text-sm font-semibold">Please select a camera first</span>
                 </div>
               )}

               {/* Fabric overlay */}
               <div className={`absolute inset-0 w-full h-full z-10 ${mode === 'preview' ? 'opacity-0 pointer-events-none' : 'block'}`}>
                 <canvas ref={canvasRef} />
               </div>
               
               {mode === 'draw' && !isReadOnly && (
                 <div className="absolute bottom-6 left-1/2 -translate-x-1/2 bg-black/80 backdrop-blur-md text-white px-5 py-3 rounded-lg flex items-center gap-3 text-sm font-semibold border border-white/10 shadow-2xl z-20 pointer-events-none">
                   <MousePointer2 size={18} className="text-white/80" /> 
                   <span>Click and drag to draw a new zone</span>
                 </div>
               )}
            </div>

            {/* Canvas Footer */}
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 mt-3 px-2 text-[11px] font-bold text-secondary-light">
              <div className="flex items-center gap-1.5 hover:text-secondary cursor-default transition-colors">
                 <Info size={14} /> Koordinat berdasarkan resolusi 1920x1080
              </div>
              <div className="flex items-center gap-1.5 hover:text-secondary cursor-default transition-colors">
                 <History size={14} /> {timeAgo}
              </div>
            </div>
          </div>

          {/* Right Column (Sidebar Configuration Panels) - 1 Column */}
          <div className="xl:col-span-1 flex flex-col gap-6 xl:gap-8 bg-[#F8FAFC] p-4 sm:p-6 rounded-2xl border border-neutral-border/50 min-w-0">
            
            {/* Panel: Zone List */}
            <div>
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-bold text-neutral-900 text-sm">Zone List</h3>
                <span className="px-2 py-1 bg-[#E2E8F0] text-secondary-dark font-extrabold text-[9px] rounded uppercase tracking-widest">{zonas.length} Total</span>
              </div>

              <div className="space-y-2 mb-4 max-h-[300px] overflow-y-auto pr-2">
                {zonas.map(z => (
                  <div 
                    key={z.zone_id}
                    onClick={() => selectZona(z.zone_id!)}
                    className={`flex items-center justify-between p-3.5 bg-white border-2 rounded-lg cursor-pointer transition-colors shadow-sm ${selectedId === z.zone_id ? 'border-[#2E7D32] shadow-[0_2px_8px_rgba(46,125,50,0.1)]' : 'border-transparent hover:border-neutral-border'}`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: z.color }}></div>
                      <span className={`text-sm font-semibold ${selectedId === z.zone_id ? 'text-[#1B4D1E] font-bold' : 'text-secondary-dark'}`}>{z.zone_name}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button 
                        type="button"
                        onClick={(e) => { e.stopPropagation(); selectZona(z.zone_id!); }}
                        className="text-secondary-light hover:text-primary transition-colors min-w-[44px] min-h-[44px] xl:min-w-0 xl:min-h-0 flex items-center justify-center"
                      >
                        <Pencil size={14} />
                      </button>
                      <button 
                        type="button"
                        disabled={isReadOnly}
                        onClick={(e) => { e.stopPropagation(); setDeleteTarget(z.zone_id!); setDeleteAlertOpen(true); }}
                        className="text-secondary-light hover:text-tertiary transition-colors disabled:opacity-40 disabled:cursor-not-allowed min-w-[44px] min-h-[44px] xl:min-w-0 xl:min-h-0 flex items-center justify-center"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Add Zone Button */}
              <button 
                type="button"
                disabled={isReadOnly}
                onClick={() => {
                  addZona({
                    zone_name: `Zone ${zonas.length + 1}`,
                    x1_pct: 0.2, y1_pct: 0.2, x2_pct: 0.5, y2_pct: 0.5,
                    color: '#4CAF50'
                  });
                  setMode('edit');
                }}
                className="w-full py-4 border-2 border-dashed border-secondary-light text-secondary-dark font-bold text-sm rounded-lg flex items-center justify-center gap-2 hover:bg-[#F1F5F9] hover:border-secondary transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Plus size={18} /> Add New Zone
              </button>
            </div>

            <hr className="border-neutral-border/80" />

            {/* Panel: Selected Zone Details */}
            <div>
               <h3 className="font-bold text-neutral-900 text-sm mb-6">Selected Zone Details</h3>
               
               {selectedZoneData ? (
                 <>
                   <div className="mb-5">
                     <label className="text-[10px] font-extrabold text-secondary uppercase tracking-widest mb-2 block">Zone Name</label>
                     <div className="relative group">
                       <input 
                         className="w-full bg-[#E2E8F0]/60 border-none rounded-md px-3 py-2.5 text-sm font-bold text-neutral-900 focus:ring-1 focus:ring-primary outline-none transition-shadow pr-10 disabled:opacity-60 disabled:cursor-not-allowed"
                         value={selectedZoneData.zone_name}
                         disabled={isReadOnly}
                         onChange={(e) => updateZona(selectedId!, { zone_name: e.target.value })}
                         placeholder="Enter zone name..."
                       />
                       <Pencil size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-secondary-light group-focus-within:text-primary transition-colors pointer-events-none" />
                     </div>
                   </div>

                   <div className="mb-6">
                     <label className="text-[10px] font-extrabold text-secondary uppercase tracking-widest mb-2 block">Koordinat (PX)</label>
                     <div className="grid grid-cols-2 gap-3">
                        <div className="bg-[#E2E8F0]/60 p-2.5 rounded-md">
                          <span className="text-[9px] font-bold text-secondary uppercase tracking-wider block">X1</span>
                          <div className="font-extrabold text-neutral-900 text-sm mt-0.5 leading-none">{Math.round(selectedZoneData.x1_pct * 1920)}</div>
                        </div>
                        <div className="bg-[#E2E8F0]/60 p-2.5 rounded-md">
                          <span className="text-[9px] font-bold text-secondary uppercase tracking-wider block">Y1</span>
                          <div className="font-extrabold text-neutral-900 text-sm mt-0.5 leading-none">{Math.round(selectedZoneData.y1_pct * 1080)}</div>
                        </div>
                        <div className="bg-[#E2E8F0]/60 p-2.5 rounded-md">
                          <span className="text-[9px] font-bold text-secondary uppercase tracking-wider block">X2</span>
                          <div className="font-extrabold text-neutral-900 text-sm mt-0.5 leading-none">{Math.round(selectedZoneData.x2_pct * 1920)}</div>
                        </div>
                        <div className="bg-[#E2E8F0]/60 p-2.5 rounded-md">
                          <span className="text-[9px] font-bold text-secondary uppercase tracking-wider block">Y2</span>
                          <div className="font-extrabold text-neutral-900 text-sm mt-0.5 leading-none">{Math.round(selectedZoneData.y2_pct * 1080)}</div>
                        </div>
                     </div>
                   </div>

                   <div className="mb-6">
                     <label className="text-[10px] font-extrabold text-secondary uppercase tracking-widest mb-2 block">Skew (Kemiringan)</label>
                     <div className="grid grid-cols-2 gap-3">
                        <div className="bg-[#E2E8F0]/60 p-2.5 rounded-md">
                          <span className="text-[9px] font-bold text-secondary uppercase tracking-wider block">Skew X</span>
                          <input 
                            type="number"
                            disabled={isReadOnly}
                            className="bg-transparent border-none w-full text-sm font-extrabold outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                            value={Math.round(selectedZoneData.skew_x || 0)}
                            onChange={(e) => updateZona(selectedId!, { skew_x: parseInt(e.target.value) || 0 })}
                          />
                        </div>
                        <div className="bg-[#E2E8F0]/60 p-2.5 rounded-md">
                          <span className="text-[9px] font-bold text-secondary uppercase tracking-wider block">Skew Y</span>
                          <input 
                            type="number"
                            disabled={isReadOnly}
                            className="bg-transparent border-none w-full text-sm font-extrabold outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                            value={Math.round(selectedZoneData.skew_y || 0)}
                            onChange={(e) => updateZona(selectedId!, { skew_y: parseInt(e.target.value) || 0 })}
                          />
                        </div>
                     </div>
                   </div>

                   <div className="mb-8">
                     <label className="text-[10px] font-extrabold text-secondary uppercase tracking-widest mb-3 block">Detection Color</label>
                     <div className="flex gap-3">
                        {['#1B4D1E', '#3B82F6', '#F59E0B', '#A855F7'].map(color => (
                          <button
                            type="button"
                            key={color}
                            disabled={isReadOnly}
                            onClick={() => updateZona(selectedId!, { color: color })}
                            className={`w-9 h-9 xl:w-8 xl:h-8 rounded-full cursor-pointer transition-transform disabled:opacity-50 disabled:cursor-not-allowed ${selectedZoneData.color === color ? 'ring-2 ring-offset-2 border border-white scale-110' : 'hover:scale-105'}`}
                            style={{ backgroundColor: color, borderColor: selectedZoneData.color === color ? color : undefined }}
                            aria-label={`Set color ${color}`}
                          ></button>
                        ))}
                     </div>
                   </div>
                 </>
               ) : (
                 <div className="text-sm text-secondary text-center py-8">
                   Select a zone from the list or draw on canvas to view details.
                 </div>
               )}

               <Button 
                 onClick={saveAll}
                 disabled={isSaving || isReadOnly}
                 className="w-full min-h-[44px] xl:min-h-0 bg-[#0A3A17] hover:bg-[#1B4D1E] text-white flex items-center justify-center gap-2 py-3.5 rounded-lg shadow-[0_4px_14px_rgba(10,58,23,0.2)] transition-all font-bold text-sm disabled:opacity-70"
               >
                 <Database size={18} className="fill-white/10" /> {isSaving ? 'Saving...' : 'Save to Database'}
               </Button>
            </div>
          </div>
        </div>

      </div>
      
      <AlertDialog 
        isOpen={deleteAlertOpen}
        onClose={() => { setDeleteAlertOpen(false); setDeleteTarget(null); }}
        onConfirm={() => {
          if (deleteTarget === 'all') {
            clearAll();
          } else if (deleteTarget) {
            deleteZone(deleteTarget);
          }
          setDeleteAlertOpen(false);
          setDeleteTarget(null);
        }}
        title={deleteTarget === 'all' ? "Delete All Zones" : "Delete Zone"}
        description={deleteTarget === 'all' ? "Are you sure you want to delete all zones on this camera? This action cannot be undone." : "Are you sure you want to delete this zone? This action cannot be undone."}
        confirmText="Delete"
        cancelText="Cancel"
      />
    </>
  );
}
