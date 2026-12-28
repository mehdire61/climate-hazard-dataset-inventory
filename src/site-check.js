(function () {
  'use strict';
  const app = window.InventoryApp;
  const host = document.getElementById('site-check-view');
  if (!app || !host || !window.SiteScreening || !window.SiteProviders || !window.SiteGeometry) return;
  const data = app.data;
  const buildIdentity = {id:data.meta.build_id,version:data.meta.revision,catalogSnapshotDate:data.meta.snapshot_date};
  const originalBuildSuffix = '__' + buildIdentity.id;
  const products = data.products;
  const rules = data.screening.rules;
  const screeningMetadata = {schemaVersion: data.screening.schema_version, reviewDate: data.screening.review_date, catalogRevision: data.screening.catalog_revision};
  const examples = data.examples && Array.isArray(data.examples.examples) ? data.examples.examples : [];
  const caseStudies = data.caseStudies || [];
  let activeCase = null;
  const supported = new Set(window.SiteProviders.supported);
  const byId = new Map(products.map(p => [p.product_id, p]));
  const shortNames = {ghcn_daily: 'GHCN-Daily', noaa_coops_water_level: 'CO-OPS water level', usgs_streamflow: 'USGS streamflow'};
  const geography = data.geography || {examples: [], states: []};
  let query = {mode: 'point', lat: 38.9, lon: -77.04, radiusKm: 100, start: '2020-07-01', end: '2020-07-03'};
  let draftMode = 'point', draftPoint = {...query}, draftArea = null, draftBufferKm = 0;
  let pointChosen = false, rectangleEdited = false, checkedCustomSite = false;
  let mapApi = null, areaController = null, areaGeneration = 0, areaLookup = null, hucDetailTarget = null;
  let pendingBoundary = null, boundaryCheckError = '', activeHucSearch = null, pickingLocation = false;
  let screeningWorker=null,workerGeometry=null,screeningController=null;
  const recentHucPages = new Map(), recentNamedAreas = new Map();
  const grdc = {catalogue:null,query:null,stations:[],selected:'',page:0,generation:0,busy:false,error:''};
  const grdcPageSize=8;
  let stationSearch = '', stationRelation = 'all', stationPage = 0, candidateDrawerOpen = false, stationChoiceRequired = false;
  let coopsFilter = 'matching';
  let stationNetwork = 'all', chartResizeObserver = null;
  const stationPageSize = 25;
  let results = [], selectedId = 'ghcn_daily', statusFilter = 'all', actionFilter = '', hazardFilter = null, searchTerm = '', liveOnly = false, accessFilterValue = '';
  let compareAllDatasets = false, explicitSelection = false;
  let measurementId='';
  const measurementChoice=()=>SiteShortlist.measurement(hazardFilter,measurementId);
  const measurementFacts=(id=selectedId)=>SiteShortlist.measurementFacts(hazardFilter,measurementId,id,id===selectedId?accessOptions:{});
  const stationHazard=()=>measurementId==='daily-rain'?'precipitation':hazardFilter;
  const evidenceScope=()=>({hazard:hazardFilter,measurement:measurementId});
  const shortlistLimit = 3;
  const projectEvidence = new Map();
  let keptResults=[],keptFootprints={},keptLineage=null,keptGeneration=0,unsavedKept=false;
  function warnOnLeave(event){event.preventDefault();event.returnValue='';}
  function keptChanged(dirty){
    if(dirty){projectImportGeneration++;activeCase=null;}
    unsavedKept=dirty;
    if(dirty)window.addEventListener('beforeunload',warnOnLeave);
    else window.removeEventListener('beforeunload',warnOnLeave);
  }
  const keptShapeHashes=new WeakMap();
  let availabilityController = null;
  let checkOnHazardChoice = false;
  let coopsProduct = 'water_level', timelineFull = true;
  let restoringProject=false, mapUserCollapsed=false, projectImportGeneration=0, shareGeneration=0;
  const recentKey='climate-inventory-projects-v1';
  let discovery = null, sample = null, savedLabel = '', selectedStationId = '', activeSeries = 0;
  let stationDownloadPlan = null;
  let loading = '', loadingKind = '', networkError = '', controller = null, generation = 0, dirty = false;
  let accessPlan = null, accessFileResult = null, accessOptions = {}, accessError = '', accessLoading = false, accessController = null, accessGeneration = 0, fileSearch = '', filePage = 0;
  const openScenes=new Set();
  const projectFileSearches = new Map();
  let lakeFilter = '', showAllLakes=false, stationSort='relevance';
  let selectedFileKeys = new Set();
  let fileBatchSource = null, fileBatchPlan = null;
  let accessPlatform = /Win/i.test(navigator.platform) ? 'windows' : 'unix';
  const node = (tag, attrs = {}, ...children) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (v !== undefined && v !== null) e.setAttribute(k, v);
    }
    for (const child of children.flat()) if (child !== null && child !== undefined) e.append(child instanceof Node ? child : document.createTextNode(String(child)));
    return e;
  };
  function userError(error) {
    if(error?.code==='SOAP_SERVER_FAULT'||/java\.lang\.[A-Za-z]+Exception/.test(error?.message||''))return 'NOAA’s station inventory service could not complete this check. Retry later or inspect the linked station inventory.';
    if(error?.name==='SyntaxError')return 'This file or response is not valid JSON. Check that it is complete, re-export it and try again.';
    if(['TypeError','ReferenceError','RangeError'].includes(error?.name))return 'The operation could not complete. Check the input and connection, then retry. Reload the page if it persists.';
    return error?.message || 'The operation failed. Check the input and try again.';
  }
  const button = (label, onClick, cls = 'btn small', attrs = {}) => node('button', {type: 'button', class: cls, onclick: onClick, ...attrs}, label);
  const p = (text, cls = 'sc-help') => node('p', {class: cls}, text);
  const prose = (text, cls) => p(app.readingText(text),cls);
  const link = (url, label, cls = '') => {
    try {
      const u = new URL(url);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return node('span', {}, label);
      return node('a', {href: u.href, target: '_blank', rel: 'noopener noreferrer', class: cls}, label);
    } catch (_) { return node('span', {}, label); }
  };
  const badge = (label, status = '') => node('span', {class: 'sc-badge ' + status}, label);
  const human = text => ({ALLOWED:'Allowed',ALLOWED_WITH_CONDITIONS:'Allowed with conditions',PERMITTED_WITH_CONDITIONS:'Permitted with conditions',PROHIBITED_WITHOUT_PERMISSION:'Prohibited without permission',RECORD_SPECIFIC:'Record-specific terms; inspect the selected record',OPEN_WITH_CONDITIONS:'Allowed with conditions',PUBLIC_DOMAIN:'Public domain',UNKNOWN:'Not established',RESTRICTED:'Restricted',LICENSE_REQUIRED:'License required',PROVIDER_SPECIFIC:'Check provider terms'}[text] || String(text || 'Not established'));
  const supportLabels={area:'Mapped areas',station:'Station data',grid:'Gridded data',event:'Event reports',track:'Storm tracks',climate_state:'Climate scenarios',acquisition:'Satellite passes',model:'Model output'};
  const timeLabels={six_minute_hourly:'6-minute or hourly',daily:'Daily',daily_accumulations:'Daily totals',weekly:'Weekly',eight_day:'8-day composite',daily_index:'Daily index; selected accumulation window',daily_monthly:'Daily or monthly',monthly:'Monthly',monthly_annual:'Monthly or annual',monthly_seasonal_annual:'Monthly, seasonal or annual',annual_monthly_seasonal:'Annual, monthly or seasonal',hourly:'Hourly',hourly_interval:'Hourly intervals',hourly_or_finer:'Hourly or finer',hourly_synoptic:'Hourly or synoptic',half_hourly:'30-minute',three_hourly:'3-hourly',two_minute:'2-minute',accumulation_specific:'Accumulation depends on the field',mixed:'Timing depends on the variable',overpass:'Overpass times',irregular_track:'Track times',monthly_irregular:'Monthly with gaps',return_period_scenario:'Return-period scenarios'};
  const dateRange = q => q.start === q.end ? q.start : q.start + ' → ' + q.end;
  const displayDates = q => new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}).formatRange(Date.parse(q.start),Date.parse(q.end)).replace(/\s*–\s*/g,'–');
  const displayTimestamp = (value, zone = 'UTC') => String(value).replace(/\.000Z$/, 'Z').replace('T', ' ').replace(/Z$/, ' ' + zone);
  const previewPeriod = value => value.startTime && value.endTime ? displayTimestamp(value.startTime, 'UTC') + ' → ' + displayTimestamp(value.endTime, 'UTC') : dateRange(value);
  const previewWindow = (station, allowUnverified = false) => {
    const window = SiteProviders.previewWindow(selectedId, query, station, {allowUnverified,preferredElements:scopedPreviewKeys()});
    return {...window, days: window.available === false ? 0 : Math.round((Date.parse(window.end) - Date.parse(window.start)) / 86400000) + 1};
  };
  function previewCounts() {
    const keys=scopedPreviewKeys(), series=(sample?.series||[]).filter(s=>!keys||keys.includes(s.key));
    const count=series.reduce((n,s)=>n+s.points.filter(p=>Number.isFinite(p.value)).length,0);
    const totals=series.reduce((n,s)=>n+s.points.filter(p=>Number.isFinite(p.multiDay?.value)).length,0);
    const quantified=selectedId==='ghcn_daily'?series.reduce((n,s)=>n+SiteObservationChart.model(s,sample.window,selectedId).quantifiedCount,0):count;
    return {count,quantified,totals,variable:keys?stationHazard():''};
  }
  function previewEvidenceLabel({count,totals,variable}=previewCounts()) {
    const daily=selectedId==='ghcn_daily', values=daily?['daily',variable,'values'].filter(Boolean).join(' '):'values';
    return (savedLabel ? 'Saved preview · ' : '') + (count ? 'Preview '+values+' returned' : 'No numeric '+values+(daily?'':' returned in this preview')) + (daily&&totals?'; '+totals+' multi-day total'+(totals===1?'':'s'):'') + (sample?.window ? ' · '+previewPeriod(sample.window) : '');
  }
  function missingPreviewMessage({count,quantified,totals,variable}) {
    if(variable&&count&&!quantified)return 'The provider returned '+variable+' reports, but none has a quantified daily value that passes the displayed flag checks. Inspect the provider flags below.';
    if (!variable || count || totals) return '';
    const label={temperature:'daily maximum or minimum temperature',precipitation:'precipitation amount',snow:'daily snowfall'}[variable];
    const partial=sample?.window&&(sample.window.start!==query.start||sample.window.end!==query.end);
    return 'No '+label+' was returned for this station in the preview period.'+(partial?' The preview covers only part of the project. Check the variable’s dates and try a narrower window.':'');
  }
  const coordinate = (v, positive, negative) => Math.abs(v).toFixed(3) + '° ' + (v < 0 ? negative : positive);
  const siteLabel = q => q.mode === 'area' ? q.areaName || 'Project area' : coordinate(q.lat, 'N', 'S') + ', ' + coordinate(q.lon, 'E', 'W');
  const resultFor = id => results.find(r => r.productId === id);
  const lookupStatus = status => ['unresolved', 'event', 'special'].includes(status);
  const screeningFamily = result => result.label;
  const reveal = (target, behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth') => {
    if (!target || host.hidden) return;
    target.focus({preventScroll: true});
    target.scrollIntoView({behavior, block: 'start'});
  };
  const field = (id, label, type, value, extra = {}) => node('div', {class: 'sc-field'}, node('label', {for: id}, label), node('input', {id, name: id, type, value, required: '', ...extra}));
  const fact = (label, value) => node('div', {}, node('dt', {}, label), node('dd', {}, value || 'Not established'));
  const accessLabels = {station: 'Station preview & data', files: 'Provider files', request: 'Prepare a download request', external: 'Get data from the provider site'};
  function accessProfile(id, project) {
    if (supported.has(id)) return {kind: 'station', label: accessLabels.station};
    if (window.SiteAccess) return window.SiteAccess.describe(id,project,hazardFilter,measurementId);
    const product = byId.get(id);
    return {kind: 'external', label: accessLabels.external, summary: 'Access-route configuration is unavailable in this build.', auth: 'See provider terms', spatialDelivery: 'Provider-specific', temporalDelivery: 'Provider-specific', verification: {label: 'Route not configured'}, docsUrl: product.documentation_url, providerUrl: product.access_url};
  }

  const intro = node('div', {class: 'sc-intro'},node('div', {},
    node('h1', {id: 'sc-heading', tabindex:'-1'}, 'Check data for your project'),
    p('Screen historical observations, reference datasets and selected modeled scenarios. Downscaled future climate projections are outside this inventory.','sc-intro-scope'),
    node('details', {class:'sc-scope'},node('summary',{},'Geographic scope'),p('Global and regional datasets. Integrated river and coastal station tools primarily serve U.S. locations and territories. GHCN-Daily weather stations are international. Coverage varies by variable and period.'))),
    node('ol',{class:'sc-steps','aria-label':'How to check a site'},
      node('li',{},'Set a point or boundary and dates.'),
      node('li',{},'Select ',node('strong',{},'Check site'),', then choose a hazard.'),
      node('li',{},'Inspect files, observations and gaps.')));
  host.setAttribute('aria-labelledby', 'sc-heading');
  const form = node('form', {class: 'sc-query', novalidate: ''});
  const modeSelect = node('select', {id: 'sc-mode', class: 'sc-select'}, node('option', {value: 'point'}, 'Point'), node('option', {value: 'area'}, 'Project area'));
  const locationFields = node('div', {class: 'sc-location-fields'});
  const rangeField = node('div', {class: 'sc-field'});
  const coopsDateGuidance = 'This CO-OPS preview uses UTC dates. To cover a full local calendar day, include the previous UTC date if the station is ahead of UTC or the next UTC date if it is behind UTC.';
  const coopsDateNote = node('p', {id:'sc-coops-date-note', class:'sc-period-note', hidden:''});
  form.append(node('div', {class: 'sc-query-grid'},
    node('div', {class: 'sc-field'}, node('label', {for: 'sc-mode'}, 'Location type'), modeSelect), locationFields, rangeField,
    field('sc-start', 'Start date', 'date', query.start, {'aria-describedby':coopsDateNote.id}),
    field('sc-end', 'End date', 'date', query.end, {'aria-describedby':coopsDateNote.id})), coopsDateNote);
  const periodSelect = node('select', {id: 'sc-period', class: 'sc-select', 'aria-describedby': 'sc-period-note'},
    node('option', {value: 'dates'}, 'Custom dates'),
    ...[1, 3, 7, 10, 14, 30].map(days => node('option', {value: days}, 'Past ' + days + (days === 1 ? ' day' : ' days'))),
    node('option', {value: 'days'}, 'Custom number of days'));
  const periodCount = field('sc-past-days', 'Number of days', 'number', 7, {min: 1, step: 1, inputmode: 'numeric', 'aria-describedby': 'sc-period-note'});
  periodCount.classList.add('sc-period-count'); periodCount.hidden = true;
  const periodNote = p('', 'sc-period-note'); periodNote.id = 'sc-period-note'; periodNote.setAttribute('role', 'status');
  const resultsJump=button('View results',()=>reveal(overview),'btn small sc-results-jump',{'aria-controls':'sc-overview',hidden:''});
  let periodError = '';
  const runSite = node('button', {type: 'submit', class: 'btn primary', id: 'sc-run', 'aria-describedby':'sc-check-guidance', title:'Screen the catalog and check available public listings for the selected hazard.'}, 'Check site →');
  form.append(node('div', {class: 'sc-period'}, node('div', {class: 'sc-field'}, node('label', {for: 'sc-period'}, 'Quick period'), periodSelect), periodCount, periodNote));
  const checkGuidance = node('span', {id:'sc-check-guidance',role:'status'});
  const checkActions = node('div',{class:'sc-check-actions'},checkGuidance,runSite,resultsJump);
  const queryHint = node('span', {}, 'WGS84 coordinates · west/south negative · historical dates');
  form.append(node('div', {class: 'sc-query-foot'}, queryHint));
  const inputError = node('div', {id:'sc-project-errors', class: 'sc-error', role: 'alert', tabindex:'-1', hidden: ''});
  const dateCorrections=node('div',{class:'sc-project-actions',hidden:''},...['start','end'].map(key=>
    button('Edit '+key+' date',()=>document.getElementById('sc-'+key).focus(),'btn small')));
  form.querySelector('.sc-query-grid').after(inputError,dateCorrections);
  const geographyPanel = node('div', {class: 'sc-geography'});
  const geometryControls = node('div', {class: 'sc-geometry-controls'});
  const pointHelp = node('div', {class: 'sc-point-help'}, node('h2', {}, 'Confirm the location'), p('The radius is measured along Earth’s surface.', ''), button('Pick a point on the map', () => mapApi?.beginPoint(), 'btn small'));
  const areaControls = node('div', {class: 'sc-area-controls', hidden: ''});
  const areaMethod = node('select', {id: 'sc-area-method', class: 'sc-select', 'aria-label': 'Choose area source'},
    node('option', {value:'huc'}, 'U.S. hydrologic unit (HUC)'),
    node('option', {value:'mrb'}, 'Global major river basin (GRDC)'),
    node('option', {value:'atlas'}, 'Global local sub-basin (BasinATLAS)'),
    node('option', {value: 'saved'}, 'Saved boundaries'), node('option', {value: 'named'}, 'Find a named boundary'), node('option', {value: 'rectangle'}, 'Draw / enter rectangle'), node('option', {value: 'upload'}, 'Upload GeoJSON or KML'));
  const savedArea = node('select', {id: 'sc-saved-area', class: 'sc-select', 'aria-label': 'Saved project boundary'}, node('option', {value: ''}, 'Choose a saved boundary…'));
  for (const area of geography.examples || []) savedArea.append(node('option', {value: area.id}, area.name));
  const savedAreaBox = node('div', {'data-area-method': 'saved'}, savedArea, p('These boundaries include source details and work offline.', 'sc-area-help'));
  const areaKind = node('select', {id: 'sc-area-kind', class: 'sc-select', 'aria-label': 'Boundary type'}, node('option', {value: 'county'}, 'US county'), node('option', {value: 'state'}, 'US state / territory'), node('option', {value: 'place'}, 'US city / place'), node('option', {value: 'country'}, 'Country'));
  const areaState = node('select', {id: 'sc-area-state', class: 'sc-select', 'aria-label': 'State for boundary search'}, node('option', {value: ''}, 'Any US state'));
  for (const state of geography.states || []) areaState.append(node('option', {value: state.id}, state.name));
  const areaText = node('input', {id: 'sc-area-text', class: 'sc-search', type: 'search', placeholder: 'Boundary name…', 'aria-label': 'Boundary name'});
  const basinCountry=node('select',{id:'sc-basin-country',class:'sc-select','aria-label':'Country filter for global basins'},node('option',{value:''},'All countries and territories'));
  const basinCountries=new Map((data.countryBoundaries?.features||[]).map(f=>[f.properties.id,f.properties.name]));
  for(const [id,name] of [...basinCountries].sort((a,b)=>a[1].localeCompare(b[1])))basinCountry.append(node('option',{value:id},name));
  const basinLevel=node('select',{id:'sc-basin-level',class:'sc-select','aria-label':'Pfafstetter level'},node('option',{value:'l6'},'Level 6 · finer sub-basins'),node('option',{value:'l5'},'Level 5 · larger sub-basins'));
  const basinHint=p('','sc-area-help');basinHint.id='sc-basin-hint';
  let lastLookupPoint=null;
  const globalMode=()=>['mrb','atlas'].includes(areaMethod.value);
  const hucLevel = node('select', {class:'sc-select', 'aria-label':'Hydrologic unit level'},
    node('option',{value:'huc12'},'HUC12 · subwatershed'), node('option',{value:'huc10'},'HUC10 · watershed'), node('option',{value:'huc8'},'HUC8 · subbasin'),
    node('option',{value:'huc6'},'HUC6 · basin'), node('option',{value:'huc4'},'HUC4 · subregion'), node('option',{value:'huc2'},'HUC2 · region'));
  const hucDetailHelp = node('p', {id:'sc-huc-detail-help', class:'sc-area-help'}, 'Use screening for routine station searches. Choose full USGS geometry when your decision depends on whether a station close to the basin boundary falls inside.');
  const hucDetail = node('select', {class:'sc-select', 'aria-label':'WBD boundary detail', 'aria-describedby':hucDetailHelp.id},
    node('option',{value:'screening'},'USGS screening · 0.00001° tolerance'), node('option',{value:'full'},'Full USGS geometry'));
  const hucPick = button('Pick location on map', () => {
    if (hucPick.getAttribute('aria-pressed') === 'true') {mapApi.cancelDrawing(); return;}
    resetAreaSearch(); mapApi?.beginHucPick(); mapContainer.focus();
  }, 'btn small', {id:'sc-huc-pick','aria-pressed':'false'});
  const hucCoordinates = node('div', {class:'sc-huc-coordinates'},
    field('sc-huc-lat','Latitude','number','',{min:-90,max:90,step:'any',required:null}),
    field('sc-huc-lon','Longitude','number','',{min:-180,max:180,step:'any',required:null}));
  const hucFromSite = node('p',{class:'sc-area-help',hidden:''},'Coordinates from your selected site point.');
  const hucLocation = node('details', {class:'sc-disclosure',id:'sc-huc-location'},
    node('summary',{},'Find a unit by location'), hucPick, hucFromSite, hucCoordinates,
    button('Find unit at coordinates', findHucAtCoordinates, 'btn small', {id:'sc-huc-find'}));
  const hucHelp = p('HUC12 is the primary U.S. assessment unit. Choose a unit to screen its mapped area. A custom upstream drainage area requires outlet delineation. Full detail may exceed the browser geometry limit.', 'sc-area-help');
  hucHelp.append(' For an outlet, ',link('https://streamstats.usgs.gov/ss/','delineate a basin in StreamStats'),' or ',link('https://api.water.usgs.gov/docs/nldi/basin/','retrieve the upstream basin for an NLDI feature'),'. Import the resulting WGS84 polygon using Upload GeoJSON.');
  const hucInfo = node('details', {class:'sc-disclosure'}, node('summary',{},'About HUC boundaries and upstream drainage'), hucHelp);
  const hucHint = node('p', {id:'sc-huc-hint',class:'sc-area-help'}, 'Leave blank to browse, or enter a name, a parent HUC or a complete code.');
  const areaSearchButton = button('Find boundaries', () => searchAreas(), 'btn small');
  const areaMatches = node('div', {class: 'sc-area-matches'});
  const areaStatus = p('', 'sc-area-help'); areaStatus.setAttribute('role', 'status');
  const namedAreaBox = node('div', {'data-area-method': 'named'}, node('div', {class: 'sc-area-row'}, areaKind, areaState),
    hucLevel, hucDetail, hucDetailHelp, hucHint, basinCountry, basinLevel, basinHint, node('div', {class: 'sc-area-row'}, areaText, areaSearchButton), areaStatus, areaMatches, hucLocation, hucInfo);
  const rectangleBox = node('div', {'data-area-method': 'rectangle', hidden: ''},
    node('div', {class: 'sc-rectangle-fields'}, field('sc-west', 'West', 'number', -77.3, {step: 'any'}), field('sc-south', 'South', 'number', 38.8, {step: 'any'}), field('sc-east', 'East', 'number', -76.9, {step: 'any'}), field('sc-north', 'North', 'number', 39.1, {step: 'any'})),
    node('div', {class: 'sc-area-row'}, button('Use rectangle', useRectangle, 'btn small',{id:'sc-apply-rectangle'}), button('Draw two corners', () => mapApi?.beginRectangle(), 'btn small')),
    p('West > east means a dateline-crossing rectangle. A rectangle is a search footprint, not an administrative boundary.', 'sc-area-help'));
  const uploadInput = node('input', {id: 'sc-area-file', type: 'file', 'aria-describedby':'sc-upload-error', accept: '.json,.geojson,.kml,application/geo+json,application/json,application/vnd.google-earth.kml+xml'});
  const uploadError=node('p',{id:'sc-upload-error',class:'sc-error',role:'alert',hidden:''});
  const uploadBox = node('div', {'data-area-method': 'upload', hidden: ''}, node('label', {class: 'sc-label', for: 'sc-area-file'}, 'Polygon file · GeoJSON or KML'), uploadInput, uploadError, p('Use WGS84 polygons up to 8 MB. NAD83 GeoJSON can use EPSG:1188 (4 m accuracy) in the mapped part of Canada, the contiguous U.S. and mainland Alaska, including eligible islands and nearshore areas. For shapefiles or KMZ, export the polygon layer as WGS84 GeoJSON in GIS.', 'sc-area-help'));
  const areaSelection = node('div', {class: 'sc-area-selection'});
  areaControls.append(node('h2', {}, 'Choose a project area'), areaMethod, savedAreaBox, namedAreaBox, rectangleBox, uploadBox, areaSelection);
  geometryControls.append(pointHelp, areaControls);
  const mapContainer = node('div', {id: 'sc-project-map', class: 'sc-project-map', 'aria-label': 'Project location and candidate stations', role: 'region'});
  const mapNotice = p('', 'sc-map-notice'); mapNotice.setAttribute('role', 'status');
  const mapLegend = p('', 'sc-map-legend');
  const mapStationSummary = node('span', {}, 'No candidate stations loaded');
  const mapState = node('span', {}, 'Submitted geometry');
  const basemapStatus = node('span', {class:'sc-basemap-status',role:'status'}, 'Regional overview');
  let basemapFailed = false;
  const onlineMap = button('Online detail', () => mapApi?.setOnline(basemapFailed || onlineMap.getAttribute('aria-pressed') !== 'true'),
    'sc-map-button', {'aria-pressed':'false',title:'Load detailed OpenStreetMap tiles for the visible area from OpenFreeMap.'});
  const expandMap = button('Expand map', () => {geographyPanel.classList.toggle('expanded'); expandMap.textContent = geographyPanel.classList.contains('expanded') ? 'Compact map' : 'Expand map'; requestAnimationFrame(() => {mapApi?.invalidate(); mapApi?.fit();});}, 'sc-map-button');
  const mapFrame = node('div', {class: 'sc-map-frame'}, node('div', {class: 'sc-map-toolbar'}, mapState, node('span', {}, button('Fit project', () => mapApi?.fit(), 'sc-map-button'), button('Fit stations',()=>mapApi?.fitCandidates(),'sc-map-button'), onlineMap, expandMap)), mapContainer, mapLegend,
    node('div', {class: 'sc-map-foot'}, mapStationSummary, basemapStatus), mapNotice);
  geographyPanel.append(geometryControls, mapFrame);
  const mapTools=node('details',{class:'sc-map-tools'},node('summary',{},'Map and boundary tools'),geographyPanel);form.append(mapTools,checkActions);
  function showProjectMap() {if (!mapUserCollapsed && !mapTools.open) mapTools.open=true;}
  mapTools.addEventListener('toggle',()=>{mapUserCollapsed=!mapTools.open;mapApi?.setVisible(mapTools.open && !host.hidden);if(mapTools.open)requestAnimationFrame(()=>{mapApi?.invalidate();if(discovery?.stations?.length)mapApi?.fitCandidates();else mapApi?.fit();});else mapApi?.cancelDrawing();});
  const exampleBar = node('div', {class: 'sc-examples'}, node('span', {}, 'Explore saved observations'));
  for (const ex of examples) exampleBar.append(button(shortNames[ex.productId] || ex.label, () => loadExample(ex), 'sc-example', {title: ex.label}));
  if (!examples.length) exampleBar.hidden = true;
  const summary = node('div', {role: 'group', class: 'sc-summary', 'aria-label': 'Filter catalog screening results'});
  const search = node('input', {class: 'sc-search', id: 'sc-search', type: 'search', placeholder: 'Find a dataset…', 'aria-label': 'Find a dataset in site results'});
  const hazardTiles = node('div', {class: 'hazard-strip sc-hazard-tiles', role: 'group', 'aria-label': 'Choose one hazard group'});
  for (const g of data.hazard_groups) {
    const tile = button('', () => chooseHazard(g.id), 'hazard-tile sc-hazard-tile', {'data-hazard-group': g.id, 'aria-pressed': 'false', 'aria-description': g.products.length + ' datasets in the catalog'});
    const icon = document.querySelector('#tiles [data-id="' + g.id + '"] .icon');
    if (icon) tile.append(icon.cloneNode(true));
    tile.append(node('small', {'aria-hidden': 'true'}, g.products.length+' in catalog'), node('b', {}, g.label));
    tile.style.setProperty('--accent', g.color); hazardTiles.append(tile);
  }
  const allDatasets = button('All datasets', () => chooseHazard(''), 'btn small', {id: 'sc-all-datasets', 'aria-pressed': 'false'});
  const hazardCountNote=p('','sc-interest-status');
  const hazardMessage = p('', 'sc-interest-status'); hazardMessage.setAttribute('role', 'status');
  const hazardChoice = node('section', {class: 'sc-interests', tabindex: '-1', 'aria-labelledby': 'sc-interests-heading'},
    node('div', {class: 'sc-interests-heading'}, node('h2', {id: 'sc-interests-heading'}, 'Choose a hazard'), allDatasets), hazardCountNote,hazardTiles, hazardMessage);
  const liveFilter = node('input', {id: 'sc-live-only', type: 'checkbox'});
  const accessFilter = node('select', {class: 'sc-select', id: 'sc-access-filter', 'aria-label': 'Filter by how to get data'}, node('option', {value: ''}, 'All access routes'));
  for (const [value,label] of Object.entries(accessLabels)) accessFilter.append(node('option', {value}, label));
  const overview=node('section',{class:'sc-overview',id:'sc-overview',tabindex:'-1','aria-labelledby':'sc-overview-title'});
  const appliedSite=p('','sc-applied-site');
  const editSite=button('Edit site or dates',()=>{
    const focus=document.getElementById(draftMode==='area'?'sc-area-method':'sc-lat');
    if(draftMode==='area')mapTools.open=true;
    focus?.focus({preventScroll:true});
    form.scrollIntoView({block:'start'});
  },'sc-text-action');
  const caption = p('', 'sc-list-caption');
  const list = node('div', {role: 'group', class: 'sc-record-list', 'aria-label': 'Screened catalog records'});
  const panel = node('article', {class: 'sc-detail', id: 'sc-detail', tabindex: '-1'});
  const catalogToggle=node('summary',{},'Browse or filter sources');
  const catalog = node('details', {class: 'sc-catalog sc-catalog-disclosure'},catalogToggle,summary,
    node('label', {class: 'sc-live-filter', for: 'sc-live-only'}, liveFilter, 'Preview station observations'),
    node('div', {class: 'sc-list-controls'}, search), node('div', {class: 'sc-access-filter-row'}, node('label', {for: 'sc-access-filter'}, 'How to get data'), accessFilter), caption, list);
  const announce = node('div', {class: 'visually-hidden', role: 'status', 'aria-live': 'polite'});
  const summaryExport = button('Export screening evidence (JSON)', exportSummary, 'btn small', {title:'Screening evidence, selected observations and original project geometry'});
  const briefExport = button('Download screening brief (HTML)', exportScreeningBrief, 'btn primary small', {title:'Printable project and station summary'});
  const scopedExport = button('Download screening results (CSV)', exportScreeningCSV);
  const guideGroups=node('dl',{class:'sc-guide-groups'});
  const guide=node('details',{class:'sc-reading-guide',id:'sc-reading-guide'},node('summary',{},'Screening definitions and limits'),guideGroups,
    providerNotes([
      ['Date bars','Stripes mark uncertain or unchecked dates. A crossed bar means the location falls outside the mapped footprint.'],
      ['Shortlist order','Location, dates, scale and provider checks guide the selection. Established public agencies and data centres take priority among comparable sources.'],
      ['Before use','Inspect resolution, quality flags, gaps and licensing. Check how well the station, catchment or coast represents your site. For validation, check whether the observations are independent of the product.']
    ]),
    node('details',{class:'sc-disclosure'},node('summary',{},'How lakes affect drought screening'),
      p('A drought indicator can rank highly with partial land coverage. The shortlist keeps its usual priority when all three conditions hold.'),
      node('ul',{},node('li',{},'The generalized land mask covers 1% to under 5% of the basin.'),node('li',{},'Mapped lakes account for most of that share.'),node('li',{},'Under 1% of the basin lies outside the land outline.')),
      p('Check the native grid for valid cells.')));
  const projectMessage=p('','sc-project-message');projectMessage.setAttribute('role','status');
  const recentSelect=node('select',{class:'sc-select','aria-label':'Recent projects'});
  const remember=node('input',{type:'checkbox',id:'sc-remember-projects'});
  const projectFile=node('input',{type:'file',id:'sc-project-file',accept:'.json,application/json'});
  const shareField=node('input',{type:'text',readonly:'',hidden:'','aria-label':'Project link',class:'sc-share-url'});
  const projectLinkButton=button('Create project link',shareProject),projectSaveButton=button('Download project file',downloadProject);
  const projectTools=node('details',{class:'sc-project-tools'},node('summary',{},'Share or reopen a project'),
    p('Links carry project inputs. The downloaded project includes kept results, selected station readings, sources and original footprints. Share it only with people who should receive these locations and data.'),
    node('div',{class:'sc-project-actions'},projectLinkButton,projectSaveButton,node('label',{for:'sc-project-file'},'Open project file'),projectFile),shareField,
    node('label',{class:'sc-remember',for:'sc-remember-projects'},remember,'Remember recent projects on this browser'),p('Off by default. The recent list stores only inputs for five projects. Unchecking removes them.'),
    node('div',{class:'sc-project-actions'},recentSelect,button('Open selected project',openRecent),button('Clear recent projects',clearRecent)),projectMessage);
  const bottom = node('div', {class: 'sc-bottom-note'},briefExport,scopedExport,summaryExport,button('Screening definitions ↑',()=>{guide.open=true;reveal(guide.querySelector('summary'));}));
  const workspace = node('div', {class: 'sc-workspace'}, catalog, panel);
  const keptSection=node('section',{id:'sc-kept-results',hidden:'',tabindex:'-1','aria-label':'Kept results'});
  const comparison=SiteKeptComparison.create({node,button,reveal,flagText,multiDayFlagText,chartTickScale,formatChartTick,
    unit:value=>displayUnit(value),caseStudies,save:rows=>saveDownload(app.makeCSV(rows),'text/csv;charset=utf-8','kept-comparison.csv')});
  const caseNav=node('div',{class:'sc-case-nav',role:'group','aria-label':'Choose a case study'});
  const casePanel=node('section',{class:'sc-case-panel',id:'sc-case-panel',tabindex:'-1','aria-labelledby':'sc-case-question'});
  const caseSummary=node('summary',{},'Guided case studies',node('span',{},'Five plots · Explore the data and repeat each check'));
  const caseGuide=node('details',{id:'sc-cases'},caseSummary,node('div',{class:'sc-case-layout'},caseNav,casePanel));
  caseGuide.hidden=!caseStudies.length;
  for(const [i,study] of caseStudies.entries()){
    const choice=button('',()=>{
      previewCase(study);
      if(location.hash==='#site-check'||location.hash.startsWith('#site-check?case='))history.replaceState(null,'','#site-check?case='+study.id);
    },'sc-case-choice',{'data-case-id':study.id,'aria-controls':casePanel.id});
    choice.append(node('span',{'aria-hidden':'true'},String(i+1).padStart(2,'0')),
      node('span',{},node('strong',{},study.title),node('small',{},study.topic)));
    caseNav.append(choice);
  }
  if(caseStudies.length)previewCase(caseStudies[0]);
  host.append(intro, caseGuide, form, node('div',{class:'sc-project-options'},projectTools,exampleBar), hazardChoice, overview, workspace, keptSection, bottom, announce);

  function previewCase(study){
    for(const choice of caseNav.children)choice.setAttribute('aria-pressed',String(choice.dataset.caseId===study.id));
    const status=node('div',{role:'status',class:'sc-case-status'});
    casePanel.replaceChildren(
      p(study.evidence+' · '+dateRange(study.project.query),'sc-case-type'),
      node('h2',{id:'sc-case-question'},study.question),p(study.prompt),
      SiteCasePlots.render(study,{node,button,link,save:(rows,name)=>saveDownload(app.makeCSV(rows),'text/csv;charset=utf-8',name)}),
      node('dl',{class:'sc-case-facts'},study.facts.map(([value,label])=>fact(label,value))),
      node('details',{class:'sc-case-how'},node('summary',{},'How to reproduce this plot'),
        node('ol',{},study.steps.map(step=>node('li',{},step)))),
      node('details',{class:'sc-case-answer'},node('summary',{},'Show interpretation'),p(study.answer),p(study.check)),
      node('div',{class:'sc-case-actions'},
        button('Open case project',()=>openCase(study,status),'btn primary'),
        button('Download case JSON',()=>saveDownload(SiteProjectState.serialize(study.project),'application/json',study.id+'-project.json'))),
      p('Opening a project replaces your site. The JSON contains the original project. Use Download plot CSV for the plotted data.'),status);
    if(caseGuide.open)announce.textContent=study.title+'. '+study.question;
  }

  async function openCase(study,status){
    const generation=++projectImportGeneration;
    try{
      // Parse a fresh copy through the same validation as a user-supplied project.
      const state=await SiteProjectState.openFile(JSON.stringify(study.project),[...byId.keys()],data.hazard_groups.map(g=>g.id),true,{fromFilePicker:true});
      if(generation!==projectImportGeneration||!status.isConnected)return;
      if(!await restoreProject(state,study)){status.textContent='Current project retained.';return;}
      announce.textContent=study.title+' case opened. Review the saved evidence in Kept results.';
    }catch(error){status.textContent='Case could not open. '+userError(error);}
  }
  remember.addEventListener('change',()=>{if(remember.checked)saveRecent(true);else clearRecent();});
  window.addEventListener('storage',event=>{if(event.key===recentKey||event.key===null)loadRecent();});
  projectFile.addEventListener('change',async()=>{
    const file=projectFile.files?.[0],generation=++projectImportGeneration;if(!file)return;screeningController?.abort();cancelAreaLookup();invalidateShare();
    let state;
    try{if(file.size>SiteProjectState.MAX_FORMATTED_BYTES)throw Error(SiteProjectState.fileSizeError);const text=await file.text();if(generation!==projectImportGeneration)return;state=await SiteProjectState.openFile(text,[...byId.keys()],data.hazard_groups.map(g=>g.id),true,{fromFilePicker:true});if(generation!==projectImportGeneration)return;}
    catch(error){
      if(generation!==projectImportGeneration)return;
      projectMessage.textContent=error.name==='NotReadableError'?
        'The browser could not read this project. Select a local copy of the JSON file or try another browser. Your current project is unchanged.':
        'Project could not open: '+error.message;
      projectFile.value='';return;
    }
    projectFile.value='';if(await restoreProject(state))projectMessage.textContent='Project opened. Screening refreshed with this build. '+boundaryReopenNote(state);
  });
  function boundaryReopenNote(state){
    const source=state.query.areaSource;
    return (source?.hucKind||source?.censusKind)&&!source.footprintVerified?source.note:'Observations can be retrieved separately.';
  }

  form.addEventListener('input', event => {
    if (!['sc-lat', 'sc-lon', 'sc-radius', 'sc-buffer', 'sc-start', 'sc-end'].includes(event.target.id)) return;
    if (['sc-start', 'sc-end'].includes(event.target.id)) resetPeriod();
    if (draftMode === 'point') {
      draftPoint.lat = numberInput('sc-lat'); draftPoint.lon = numberInput('sc-lon'); draftPoint.radiusKm = numberInput('sc-radius');
      updateRadiusHint();
      if (['sc-lat','sc-lon'].includes(event.target.id)) pointChosen = true;
    } else draftBufferKm = numberInput('sc-buffer');
    markDirty(); updateDraftMap();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (runSite.disabled) return;
    if (pendingBoundary) {
      pendingBoundary.requested = true;
      updateCheckGuidance();
      return;
    }
    if(boundaryCheckError){boundaryCheckError='';updateCheckGuidance();}
    const next = draftQuery();
    const errors = draftErrors(next);
    if (errors.length) {
      showDraftErrors(next,errors);
      return;
    }
    // Clear the submitted drawing now. A new map lookup can start while the area worker runs.
    mapApi?.cancelDrawing();
    const lookupGeneration=areaGeneration;
    const prepared=next.mode==='area'?await screenArea(next):null;
    if(next.mode==='area'&&!prepared)return;
    setQuery(next,'submit',prepared);
    checkOnHazardChoice=!hazardFilter;
    if(hazardFilter) checkSubmittedAvailability();
    showProjectMap();
    if (next.mode === 'area' && lookupGeneration===areaGeneration && ['named','huc','mrb','atlas'].includes(areaMethod.value)) areaStatus.textContent = 'Boundary applied to this site check.';
    announce.textContent = hazardFilter === null ? 'Project applied. Choose a hazard group to see its datasets.' : 'Screened ' + scopedResults().length + ' datasets in your selection for ' + siteLabel(query) + ', ' + dateRange(query) + '.';
    reveal(hazardFilter===null?hazardChoice:overview);
  });
  periodSelect.addEventListener('change', applyRecentPeriod);
  document.getElementById('sc-past-days').addEventListener('input', applyRecentPeriod);
  search.addEventListener('input', () => { searchTerm = search.value.trim().toLowerCase(); renderList(); });
  document.addEventListener('inventory-hazard-change', event => chooseHazard(event.detail.hazard, false));
  liveFilter.addEventListener('change', () => { liveOnly = liveFilter.checked; renderList(); });
  accessFilter.addEventListener('change', () => {accessFilterValue = accessFilter.value; renderList();});
  modeSelect.addEventListener('change', () => {
    clearAreaSearch(); draftMode = modeSelect.value;
    if (draftMode==='area') {
      mapTools.open = true;
      if ((areaMethod.value==='huc' || globalMode()) && pointChosen && Number.isFinite(draftPoint.lat) && Math.abs(draftPoint.lat)<=90
          && Number.isFinite(draftPoint.lon) && Math.abs(draftPoint.lon)<=180) {
        setHucCoordinates(draftPoint); hucFromSite.hidden=false; hucLocation.open=true;
      }
    }
    pointChosen=false; renderGeometryControls(); markDirty(); updateDraftMap(true);
    if(draftMode==='area' && globalMode() && !hucFromSite.hidden)searchAreas(draftPoint);
  });
  function showAreaMethod() {
    const huc = areaMethod.value === 'huc';
    const global=globalMode(), major=areaMethod.value==='mrb';
    for (const section of areaControls.querySelectorAll('[data-area-method]')) section.hidden = section.dataset.areaMethod !== (huc || global ? 'named' : areaMethod.value);
    for (const control of [hucLevel,hucDetail,hucDetailHelp,hucHint,hucLocation,hucInfo]) control.hidden = !huc;
    hucLocation.hidden=!huc && !global;
    namedAreaBox.insertBefore(hucLocation,areaMethod.value==='atlas'?areaStatus:hucInfo);
    basinCountry.hidden=!global;basinHint.hidden=!global;basinLevel.hidden=areaMethod.value!=='atlas';
    areaKind.hidden = huc || global;
    areaState.hidden = global || (!huc && ['country','state'].includes(areaKind.value));
    areaState.setAttribute('aria-label',huc?'State for hydrologic unit search':'State for boundary search');
    areaText.placeholder = huc ? 'Name or HUC code' : 'Boundary name…';
    areaText.setAttribute('aria-label',huc ? 'Hydrologic unit name or code' : 'Boundary name');
    if (huc) areaText.setAttribute('aria-describedby',hucHint.id); else areaText.removeAttribute('aria-describedby');
    if(global) {
      areaText.placeholder=major?'Basin name or GRDC ID':'ID or Pfafstetter code';
      areaText.setAttribute('aria-label',major?areaText.placeholder:'HydroBASINS ID or Pfafstetter code');areaText.setAttribute('aria-describedby',basinHint.id);
      basinHint.textContent=(major?'Browse named river and lake basins, or search by name or ID. ':'Choose a local unit by location, HydroBASINS ID or Pfafstetter code. Its outline covers the selected unit. ')+
        'Country matches are approximate. Selection uses the whole cross-border outline. A location search includes units without a country tag.';
    }
  }
  function resetAreaSearch() {
    if(rectangleEdited){rectangleEdited=false;updateCheckGuidance();}
    cancelAreaLookup(); mapApi?.cancelDrawing(); areaLookup = null; hucDetailTarget = null; areaMatches.replaceChildren(); areaStatus.textContent = '';
  }
  function clearAreaSearch() {
    resetAreaSearch(); clearLookupCoordinates(); hucLocation.open = false;
  }
  function clearLookupCoordinates() {
    lastLookupPoint=null; hucFromSite.hidden=true;
    for (const input of hucCoordinates.querySelectorAll('input')) input.value = '';
  }
  function setHucCoordinates(point) {
    document.getElementById('sc-huc-lat').value = point.lat;
    document.getElementById('sc-huc-lon').value = point.lon;
  }
  function lookupCoordinates() {
    const lat = numberInput('sc-huc-lat'), lon = numberInput('sc-huc-lon');
    return Number.isFinite(lat) && Math.abs(lat)<=90 && Number.isFinite(lon) && Math.abs(lon)<=180 ? {lat,lon} : null;
  }
  function findHucAtCoordinates() {
    const point=lookupCoordinates();
    if (!point) {
      resetAreaSearch();
      areaStatus.textContent = 'Enter latitude from −90 to 90 and longitude from −180 to 180.'; return;
    }
    searchAreas(point);
  }
  hucCoordinates.addEventListener('input', () => {lastLookupPoint=null;hucFromSite.hidden=true; resetAreaSearch();});
  hucCoordinates.addEventListener('keydown', event => {if (event.key === 'Enter') {event.preventDefault(); findHucAtCoordinates();}});
  hucLocation.addEventListener('toggle', () => {if (!hucLocation.open && hucPick.getAttribute('aria-pressed')==='true') mapApi?.cancelDrawing();});
  let previousMethod=areaMethod.value;
  areaMethod.addEventListener('change', () => {
    const fromSite=!hucFromSite.hidden;
    const point=['huc','mrb','atlas'].includes(previousMethod) ? lastLookupPoint || lookupCoordinates() : null;
    if(globalMode() || ['mrb','atlas'].includes(previousMethod))areaText.value='';
    previousMethod=areaMethod.value;clearAreaSearch();showAreaMethod();
    if(point && (globalMode() || areaMethod.value==='huc')){
      lastLookupPoint=point;setHucCoordinates(point);hucFromSite.hidden=!fromSite;hucLocation.open=true;
    }
    if(globalMode()){hucLocation.open=!!point||areaMethod.value==='atlas';searchAreas(point);}
  });
  basinCountry.addEventListener('change',()=>searchAreas());
  basinLevel.addEventListener('change',()=>searchAreas(lastLookupPoint || lookupCoordinates()));
  showAreaMethod();
  savedArea.addEventListener('change', async () => {
    const id=savedArea.value;
    if(!id){cancelAreaLookup();return;}
    const token=beginBoundaryLoad(savedArea.selectedOptions[0].textContent);
    try{
      geography.examples=await app.loadReference('saved-areas');
      const area=geography.examples.find(a=>a.id===id);
      if(area&&token===areaGeneration&&areaMethod.value==='saved')acceptArea(area,token);
    }catch(error){if(token===areaGeneration){savedArea.value='';geometryError(userError(error));}}
    finally{finishBoundaryLoad(token);}
  });
  areaKind.addEventListener('change', () => {resetAreaSearch(); showAreaMethod();});
  function updateHucDetailLabel() {
    hucDetail.options[0].textContent='USGS screening · '+SiteAreas.screeningOffset(hucLevel.value)+'° tolerance'+(Number(hucLevel.value.slice(3))<=6?' · dissolve touching rings':'');
  }
  hucLevel.addEventListener('change', () => {
    const term = areaText.value.trim();
    if (/^\d+$/.test(term) && term.length > Number(hucLevel.value.slice(3))) areaText.value = '';
    updateHucDetailLabel(); resetAreaSearch();
  });
  hucDetail.addEventListener('change', () => {
    if (hucDetailTarget) loadNamedArea(hucDetailTarget);
  });
  areaText.addEventListener('input',()=>{clearLookupCoordinates();resetAreaSearch();});
  areaState.addEventListener('change', () => {
    if (areaMethod.value === 'huc' && isExactHuc(areaText.value.trim())) areaText.value = '';
    resetAreaSearch();
  });
  areaText.addEventListener('keydown', event => {if (event.key === 'Enter') {event.preventDefault(); searchAreas();}});
  uploadInput.addEventListener('change', uploadArea);
  rectangleBox.addEventListener('input',()=>{rectangleEdited=true;markDirty();});
  try {
    mapApi = window.ProjectMap.create(mapContainer, {
      onBasemapState(enabled, label, failed, polar){
        basemapFailed=failed; if(basemapStatus.textContent!==label) basemapStatus.textContent=label;
        onlineMap.textContent=failed?'Retry map detail':'Online detail';
        onlineMap.disabled=polar;
        onlineMap.setAttribute('aria-pressed',String(enabled && !failed && !polar));
      },
      onPoint(point) {cancelAreaLookup(); pointChosen=true; draftMode = 'point'; draftPoint = {...draftPoint, ...point}; modeSelect.value = 'point'; renderGeometryControls(); markDirty(); updateDraftMap();},
      onHucPick(active) {hucPick.textContent=active?'Cancel map pick':'Pick location on map'; hucPick.setAttribute('aria-pressed',String(active));},
      onHucPoint(point) {
        hucFromSite.hidden=true; setHucCoordinates(point);
        searchAreas(point);
      },
      onRectangle(bounds) {for (const key of ['west','south','east','north']) document.getElementById('sc-' + key).value = bounds[key]; useRectangle('drawn');},
      onStation(id) {
        if(selectedId==='grdc_discharge'&&grdc.query===query){
          const i=grdc.stations.findIndex(s=>s.id===id);
          if(i>=0){grdc.selected=id;grdc.page=Math.floor(i/grdcPageSize);renderPanel();}
        } else chooseStation(id,true);
      },
      onNotice(text) {
        mapNotice.textContent = text;
        const picking=mapContainer.classList.contains('sc-map-picking');
        if(picking!==pickingLocation){pickingLocation=picking;updateCheckGuidance();}
      },
      onLegend(text) {mapLegend.textContent = text;},
      stationAvailability(station) {
        if(selectedId==='grdc_discharge')return {state:SiteShortlist.stationPeriod(selectedId,'',station,query),label:station.dateState};
        if(['ghcn_daily','usgs_streamflow'].includes(selectedId))return stationDateLabel(station);
      },
      onStationSummary({loaded,grouped,markers}) {
        if (!loaded) mapStationSummary.textContent = 'No candidate stations loaded';
        else if (loaded===1) mapStationSummary.textContent = markers ? '1 station location · plotted on map' : '1 station location · no map marker';
        else mapStationSummary.textContent = loaded + ' station locations' + (grouped ? ' · represented by ' + markers + (markers===1?' mark':' marks') + ' · zoom or use list' : ' · all plotted, some may overlap');
      }
    });
  } catch (error) {hucPick.disabled = true; mapNotice.textContent = userError(error);}

  function keptExport(){
    if(!keptResults.length)return {};
    const current=query.mode==='area'?keptShapeHashes.get(query.geometry):null;
    const hashes=new Set(keptResults.filter(r=>r.scope.mode==='area').map(r=>r.scope.geometrySha256));
    const shapes=Object.fromEntries([...hashes].filter(h=>h!==current).map(h=>[h,keptFootprints[h]]));
    return {keptResults,...(Object.keys(shapes).length?{keptFootprints:shapes}:{}),...SiteKeptResults.lineageExport(keptResults,keptLineage)};
  }
  const creditLabel='Source citation and acknowledgments';
  function boundaryCredits(){
    return [...new Set(keptResults.flatMap(item=>item.facts.filter(([key])=>key===creditLabel).map(([,text])=>text)))];
  }
  function renderCredits(credits,print){
    return credits.map((text,i)=>{
      const details=node('details',{class:'sc-disclosure'},node('summary',{},'Boundary credit '+(i+1)+' · source citation and acknowledgments'),p(text));
      details.open=print;return details;
    });
  }
  function catalogFacts(product){
    return [['Variable',product.variable],['Units',product.units],['Spatial support',product.spatial_support],['Time support',product.temporal_support]];
  }
  function catalogInspection(profile){
    if(profile.referenceInspection)return profile.referenceInspection;
    const verification=profile.verification;
    if(!verification?.label||!verification.checkedAt||!['sample-payload-checked','sample-downloaded'].includes(verification.status))return null;
    return {level:verification.status==='sample-downloaded'?'Provider sample retrieved':'Provider sample checked',
      scope:verification.label,checkedAt:verification.checkedAt,source:profile.providerUrl,sourceLabel:'Provider record'};
  }
  function inspectionFacts(inspection){
    return SiteKeptResults.facts([['Earlier catalog inspection',inspection.level],['Sample inspected',inspection.scope],
      ['Sample inspection date',inspection.checkedAt],['Sample flag policy',inspection.flagPolicy]]);
  }
  function keptDetails(item,credits){
    const f=Object.fromEntries(item.facts),guide=SiteKeptResults.flagGuide(item);
    const rows=SiteKeptResults.displayObservationFacts(item);
    // Match the reviewed response, never a station ID alone. Preserve the original saved facts.
    const reference=item.productId==='noaa_coops_water_level'&&!f['NOAA datum-table epoch']&&f['Raw response SHA-256']&&
      caseStudies.find(c=>c.datumReference&&c.project.keptResults.some(k=>{
        const saved=Object.fromEntries(k.facts);
        return k.productId===item.productId&&['Station ID','Datum','Raw response SHA-256'].every(key=>saved[key]===f[key]);
      }))?.datumReference;
    const product=byId.get(item.productId);
    const extra=item.kind==='Catalog screening'&&product?.version===item.edition?catalogFacts(product).filter(([key])=>!Object.hasOwn(f,key)):[];
    return node('details',{class:'sc-disclosure sc-kept-item'},node('summary',{},[item.kind,item.productName,f['Station ID'],f.Datum].filter(Boolean).join(' · ')),
      p('Recorded for '+SiteKeptResults.scopeLabel(item.scope)),p('Kept '+item.keptAt+' · '+item.edition+' · '+item.build),
      item.note?p(item.note):null,node('dl',{class:'sc-facts'},rows.map(([key,value])=>
        key===creditLabel?fact('Boundary credit','See boundary credit '+(credits.indexOf(value)+1)+' below.'):
          fact(key,key==='NOAA datum-table epoch'?SiteKeptResults.displayEpoch(value):SiteKeptResults.displayArea(key,value)))),
      reference?node('p',{},'Case reference · NTDE '+reference.epoch+' · ',link(reference.source,'NOAA station datums'),' · checked '+reference.checked):null,
      extra.length?node('div',{},node('h3',{},'Current catalog details for this edition'),node('dl',{class:'sc-facts'},extra.map(([key,value])=>fact(key,value)))):null,
      guide?node('p',{},guide.text?guide.text+' ':'',link(guide.url,'Provider flag definitions')):null,
      node('div',{class:'sc-source-links'},item.sources.map((url,i)=>link(url,'Source '+(i+1)+' · '+new URL(url).hostname))));
  }
  function lineageSection(print=false){
    const view=SiteKeptResults.lineageView(keptResults,keptLineage);
    if(!keptLineage&&!view.current.length)return null;
    const section=node('section',{class:'sc-kept-lineage'},node('h3',{},'Shared inputs'));
    function records(title,entries){
      section.append(node('h4',{},title));
      if(entries===null){section.append(p('The saved project did not record shared-input guidance.'));return;}
      if(!entries.length){section.append(p('No relationship was recorded for this selection. Independence has not been assessed.'));return;}
      for(const entry of entries){
        section.append(p(entry.text,'sc-callout'));
        if(!entry.products?.length&&!entry.sources?.length)continue;
        const fields=[['Products and editions',(entry.products||[]).map(x=>x.productId+' · '+x.edition).join(', ')],['Variable',entry.variable],['Period',entry.period],['Basis',entry.basis]].filter(([,v])=>v);
        const detail=node('details',{class:'sc-disclosure'},node('summary',{},'Evidence for this relationship'),
          node('dl',{class:'sc-facts'},fields.map(([key,value])=>fact(key,value))),
          node('div',{class:'sc-source-links'},(entry.sources||[]).map((url,i)=>link(url,'Source '+(i+1)+' · '+new URL(url).hostname))));
        detail.open=print;section.append(detail);
      }
    }
    function earlier(selection,entries){
      section.append(p('Earlier selection · '+selection.map(x=>[x.productId,x.edition,x.stationId,x.start,x.end].filter(Boolean).join(' · ')).join(' / ')));
      records('Guidance saved for that selection',entries);
    }
    for(const prior of view.earlierSelections)earlier(prior.selection,prior.records);
    if(view.selectionChanged)earlier(view.recordedSelection,view.recorded);
    else if(keptLineage)records('As recorded in the project',view.recorded);
    if(!keptLineage||view.changed||view.addedDetails||view.recorded===null)records('Current guidance for the kept selection',view.current);
    return section;
  }
  function renderKept(){
    keptSection.hidden=!keptResults.length&&!unsavedKept;
    const credits=boundaryCredits();
    comparison.update(keptResults);
    const jump=document.getElementById('sc-compare-now');
    if(jump)jump.hidden=keptResults.length<2;
    keptSection.replaceChildren(node('h2',{},'Kept results ('+keptResults.length+')'),
      activeCase?node('div',{class:'sc-case-review'},
        node('strong',{},activeCase.title+' · '+activeCase.topic),
        p([activeCase.selection,activeCase.check].filter(Boolean).join(' ')),node('div',{class:'sc-case-actions'},
          button('Back to case studies',()=>{previewCase(activeCase);caseGuide.open=true;reveal(caseSummary);}),
          button('View current screening',()=>reveal(overview)),
          button('View case plot',()=>{previewCase(activeCase);caseGuide.open=true;reveal(casePanel);}))):'',
      node('div',{class:'sc-project-actions'},comparison.toggle,
        button('Save reopenable project',downloadProject,'btn small',{id:'sc-save-kept'}),
        node('span',{id:'sc-save-kept-status',role:'status'})),
      keptResults.length===1?p('Keep one more result to compare. For plots, keep each station preview with the desired variable selected.'):'',
      p(unsavedKept?'Unsaved results. Save the project before leaving. Links and recent projects keep inputs only.':'Saved evidence from earlier checks. Reopen the project file offline to review it.'),
      comparison.panel,lineageSection()||'',
      ...keptResults.map((item,i)=>node('div',{},keptDetails(item,credits),button('Remove',()=>{
        keptResults.splice(i,1);keptChanged(true);
        if(!keptResults.length)keptLineage=null;
        const hash=item.scope.geometrySha256;
        if(hash&&!keptResults.some(r=>r.scope.geometrySha256===hash))delete keptFootprints[hash];
        renderKept();
        (keptSection.querySelectorAll('[aria-label^="Remove kept result"]')[Math.min(i,keptResults.length-1)]||document.getElementById('sc-save-kept'))?.focus();
        announce.textContent='Removed kept result.';
      },'btn small',{'aria-label':'Remove kept result '+(i+1)}))),
      ...renderCredits(credits,false));
  }
  function hasPreviewValues(series){
    return series?.points.some(point=>Number.isFinite(point.value)||Number.isFinite(point.multiDay?.value));
  }
  async function keepResult(file,noteInput,scene=null){
    if(dirty)return;
    const q=query,epoch=keptGeneration,v=byId.get(selectedId),r=resultFor(selectedId),stamp=new Date().toISOString();
    const sources=[v.documentation_url,v.license_url],facts=[['Screening',r.label],['Spatial finding',r.spatial],['Temporal finding',r.temporal],
      ...[...new Set([...(r.reasons||[]),...(r.temporalQualifications||[]),...spatialFindings(r)])].map(value=>['Qualification',value]),
      ['Shared inputs',v.dependence_notes],['Hazard',hazardFilter||'All hazard groups'],['Requested measurement',measurementChoice()?.[1]],['Measurement fit',measurementFitNote()],...measurementFacts(),['Terms',v.license_id]];
    const boundary=q.areaSource;
    if(boundary?.kind==='global-basin')facts.push(...SiteGlobalBasins.facts(boundary));
    else if(boundary)facts.push(['Boundary source',boundary.dataset||boundary.kind],['Boundary feature date',boundary.featureLoadDate],['Boundary tolerance in degrees',boundary.maxAllowableOffsetDegrees],['Boundary processing',typeof boundary.processing==='string'?boundary.processing:null],['Boundary attribution',boundary.note]);
    if(boundary?.url)sources.push(boundary.url);
    let kind='Catalog screening',observations;
    if(sample){
      const series=sample.series?.[activeSeries], hasValue=hasPreviewValues(series);
      kind=hasValue?(savedLabel?'Saved observation example':'Station observations'):'Station observation check';
      if(!hasValue)facts.push(['Outcome','No numeric values for '+(series?.label||'the selected variable')+' in this preview.'],['Preview source',savedLabel?'Saved example':'Provider response']);
      facts.push(...SiteKeptResults.observation(sample,series,selectedId));
      if(hasValue)observations=SiteKeptSeries.pack(sample,series,selectedId);
      sources.push(...(sample.requests||[]).map(x=>x.url));
    }else if(selectedId==='grdc_discharge'&&grdc.catalogue&&grdc.query===q){
      kind='Station directory';
      const station=grdc.stations.find(s=>s.id===grdc.selected);
      facts.push(['Directory',grdc.catalogue.name],['Stations listed in footprint',grdc.stations.length],
        ['Station ID',station?.id],['Selected station',station?.name],['River',station?.river],
        ['Directory screening',grdcSummary().summary],['Period check',station?.dateState],['Listed periods',station?JSON.stringify(station.periods):null],['Evidence','Imported catalogue metadata. Discharge values require a separate request.']);
      sources.push('https://portal.grdc.bafg.de/');
    }else if(selectedId==='nrcs_snotel_daily_swe'&&!accessFileResult&&!accessError){
      kind='Station directory';
      const stations=accessProfile(selectedId,q).stationDirectory,station=stations.find(s=>s.id===accessOptions.stationTriplet);
      facts.push(['Directory','NRCS SNOTEL'],['Directory checked at',data.snotelStations.directoryCheckedAt],
        ['Directory screening',snotelSummary(stations).summary],['Selected station',station?.name],['Station ID',station?.id],
        ['Evidence','Directory dates only. Daily SWE values require a separate check.']);
      if(station?.wteqPeriod){
        facts.push(['Station and daily WTEQ dates',station.label],['Daily WTEQ metadata checked at',data.snotelStations.wteqPeriods.checkedAt]);
        sources.push(data.snotelStations.wteqPeriods.sourceUrl);
      }
      sources.push(data.snotelStations.sourceUrl);
    }else if(!accessFileResult&&!accessError&&accessOptions.mrmsField&&accessProfile(selectedId,q).strategy==='mrms'){
      facts.push(['Access options',JSON.stringify(accessOptions)],['Request preparation','Request not prepared']);
    }else if(accessError&&!accessFileResult){
      facts.push(['Request preparation','Request not prepared'],['Provider check',accessError],['Access options',JSON.stringify(accessOptions)]);
    }else if(accessFileResult||file){
      const listing=accessFileResult,prepared=listing.origin==='prepared';
      kind=file?(prepared?'Prepared file link':'Listed file'):(prepared?'Prepared request':'Provider file listing');
      if(!prepared&&!listing.complete&&!listing.files.length&&!scene)kind='Provider check unresolved';
      facts.push(['File check',prepared?'Prepared provider links':listing.complete?'Completed metadata search':'Incomplete metadata search'],['Files loaded',listing.files?.length||0],
        ['Search detail',(listing.notes||[]).join(' ')],['Search issue',listing.error?.message||accessError],['Access options',JSON.stringify(accessOptions)],['Contents','File metadata or prepared request only'],
        ['Metadata checked at',listing.requests?.at(-1)?.retrievedAt],['Matched items',(listing.requests||[]).length===1?listing.requests[0].numberMatched:null]);
      sources.push(...(listing.requests||[]).map(x=>x.url||x.href));
      if(listing.scenes&&!scene&&!file)facts.push(['Scenes listed',listing.scenes.length],
        ['Parent processing versions',[...new Set(listing.scenes.map(s=>s.parentProcessingVersion||'Not supplied'))].join(', ')],
        ['Missing requested layer links',listing.missingAssets]);
      if(prepared){
        const plan=accessPlan?.manifest;
        sources.push(...(plan?.requests||[]).map(x=>x.url));
        facts.push(['Station ID',plan?.station?.id],['Selected station',plan?.station?.name],['Request verification',plan?.verification?.label]);
      }
      if(file){
        facts.push(['File',file.name],['File ID',file.id],['Scene ID',listing.scenes?null:file.itemId],['Layer',file.assetKey],['Edition',file.version],
          ['Asset start',file.start],['Asset end',file.end],['Associated acquisition',file.associatedAcquisitionTime],['Checked at',file.checkedAt],
          ['Verification',file.verificationLabel],['Spatial delivery',file.spatialDelivery]);
        sources.push(file.url);
        if(file.payloadVerifiedAt)facts.push(['Earlier sample inspection',file.payloadVerifiedAt],['Inspection scope',file.payloadVerificationScope]);
        if(listing.scenes)scene=SiteStacAccess.groupScenes(listing.scenes,listing.files).find(s=>s.itemId===file.itemId);
      }
      if(scene){
        facts.push(['Listing scope','Single GFM STAC item'],...SiteStacAccess.sceneFacts(scene));
        sources.push(scene.itemUrl,...scene.files.map(f=>f.url));
        if(scene.processingNote)sources.push(SiteStacAccess.processingSource);
      }
    }else if(discovery?.emptyPreview?.stationId&&discovery.emptyPreview.stationId===selectedStationId){
      kind='Station observation check';
      const attempt=discovery.emptyPreview;
      facts.push(['Station ID',attempt.stationId],['Outcome',attempt.reason],['Attempted period',previewPeriod(attempt.window)],
        ['Datum',attempt.datum],['Sampling product',attempt.window.product],['Checked at',attempt.requests?.at(-1)?.retrievedAt]);
      sources.push(...(attempt.requests||[]).map(x=>x.url));
    }else if(networkError){
      kind='Provider check unresolved';
      facts.push(['Provider check',networkError],['Station ID',selectedStationId],['Coverage','Availability remains unresolved.']);
      sources.push(...(discovery?.requests||[]).map(x=>x.url));
    }else if(discovery||selectedId==='ghcn_daily'&&evidenceFor(selectedId)?.coverage?.emptyDirectory){
      kind='Station directory';
      const station=discovery?.stations?.find(s=>s.id===selectedStationId);
      const evidence=evidenceFor(selectedId),coverage=discovery?directorySummary():evidence.coverage;
      const state=coverage.emptyDirectory?'Empty NOAA response · Coverage unresolved':coverage.locationsOnly?'NOAA station file · Locations only':
        discovery.savedExample?'Saved example':coverage.complete?'Completed search':'Incomplete search';
      facts.push(['Directory',state],['Stations listed',coverage.total],['Selected station',station?.name],['Station ID',station?.id],
        ['Directory notes',(discovery?.notes||[]).join(' ')],['Directory checked at',discovery?discovery.requests?.at(-1)?.retrievedAt:evidence.checkedAt]);
      if(selectedId==='ghcn_daily')facts.push(['Provider metadata rows',discovery?discovery.searchedRecordsTotal:evidence.searchedRecordsTotal]);
      facts.push(['Directory screening',coverage.summary],['Period check',station&&stationDateLabel(station).label],
        ['Listed periods',station&&listedPeriods(station)],['Evidence','Station metadata only. Individual observations have not been counted.']);
      if(station&&selectedId==='noaa_coops_water_level')facts.push(['Requested datum',coopsStatus(station).selectedDatum],['Sampling product',coopsProduct]);
      sources.push(...(discovery?(discovery.requests||[]).map(x=>x.url):[evidence.source]));
      if(coverage.emptyDirectory)facts.push(['Suggested follow-up','Check NOAA ghcnd-stations.txt or a known station ID.']);
    }
    if(kind==='Catalog screening'||!supported.has(selectedId))facts.push(...catalogFacts(v));
    facts.push(['Project inspection level',kind==='Catalog screening'?(q.mode==='area'?'Boundary and catalog screening':'Point and catalog screening'):kind],
      ['Documented limitation',v.limitations?.[0]]);
    const inspection=catalogInspection(accessProfile(selectedId,q));
    if(inspection){
      facts.push(...inspectionFacts(inspection),['Catalog inspection source',inspection.source]);
      sources.push(inspection.source);
    }
    const station=discovery?.stations?.find(s=>s.id===selectedStationId)||sample?.station;
    if(station)facts.push(...gaugeAreaFacts(station,{nativeOnly:true}));
    if(selectedId==='usgs_streamflow'&&station?.metadataUrl)sources.push(station.metadataUrl);
    if(station?.locationSource&&selectedId==='ghcn_daily'){
      const {url,checkedAt,sha256}=station.locationSource;
      facts.push(['Location source','NOAA ghcnd-stations.txt · Locations only'],['Location file checked at',checkedAt],['Location file SHA-256',sha256]);
      sources.push(url);
    }
    if(r.maskQualification)facts.push(['Coverage check','Generalized map overlay. Check native cells, quality flags and coverage for the requested dates.']);
    if(['Catalog screening','Listed file','Prepared file link','Prepared request','Provider file listing'].includes(kind)){
      const rule=rules[selectedId];
      let next='Inspect native values, units, missing values and provider quality flags for the project footprint and dates.';
      if(rule.support_type==='station')next='Check station observations for the requested period and variable.';
      if(rule.time_step==='return_period_scenario')next='Check the selected scenario, return period, units and documented spatial coverage at the project site.';
      facts.push(['Remaining check',next]);
    }
    const item={schema:SiteKeptResults.schema,productId:selectedId,productName:v.product_name,edition:v.version,build:buildIdentity.id,keptAt:stamp,kind,
      note:(noteInput?.value||'').trim(),facts:SiteKeptResults.facts(facts),sources:[...new Set(sources.map(SiteKeptResults.sourceUrl).filter(Boolean))]};
    try{
      if(observations){
        const digest=await SiteAreas.sha256(JSON.stringify(observations));
        if(digest)Object.assign(item,{observationsSha256:digest,observations});
      }
      let hash;
      if(q.mode==='area')hash=keptShapeHashes.get(q.geometry)||await SiteAreas.sha256(JSON.stringify(q.geometry));
      if(epoch!==keptGeneration)return;
      item.scope=SiteKeptResults.footprint(q,hash);
      const valid=SiteKeptResults.validate(item,[v.product_id]);
      if(hash){keptShapeHashes.set(q.geometry,hash);keptFootprints[hash]=q.geometry;}
      keptResults.push(valid);keptChanged(true);renderKept();
      if(noteInput&&noteInput.value.trim()===item.note)noteInput.value='';
      announce.textContent='Kept '+kind.toLowerCase()+' for '+v.product_name+'.'+
        (valid.observations?' Saved the selected preview for comparison.':observations?
          ' Summary only. SHA-256 is unavailable in this browser context. Open the inventory over HTTPS or on localhost, then retrieve and keep the preview again to save readings.':
          ['Station observations','Saved observation example'].includes(kind)?' Summary only. This preview could not be stored for plotting.':'');
      const feedback=document.getElementById('sc-keep-status');if(feedback)feedback.textContent=announce.textContent;
    }catch(error){announce.textContent=userError(error);const feedback=document.getElementById('sc-keep-status');if(feedback)feedback.textContent=announce.textContent;}
  }
  function projectState(){return {schema:'climate-inventory-project/1',query,selectedId,hazard:hazardFilter,...(measurementId?{measurement:measurementId}:{}),
    ...(selectedId==='spei_gd_v2'&&(!hazardFilter||hazardFilter==='drought')&&(!measurementId||measurementId==='spei')&&accessOptions.window?{speiWindow:accessOptions.window}:{}),...(!explicitSelection?{selectionMode:'automatic'}:{})};}
  function downloadProject(){
    const fromKept=document.activeElement?.id==='sc-save-kept';
    function status(text){projectMessage.textContent=text;const local=document.getElementById('sc-save-kept-status');if(local)local.textContent=text;}
    if(dirty){status('Run Check site before saving the changed inputs.');return;}
    try{
      const project={...projectState(),inventoryBuild:buildIdentity,reuse:data.meta.reuse,...keptExport()};
      saveDownload(SiteProjectState.serialize(project),'application/json','inventory-project.json');
      keptLineage=project.sharedInputEvidence?.snapshots||null;
      keptChanged(false);renderKept();status('Reopenable project downloaded.');
      if(fromKept)(keptSection.hidden?document.getElementById('sc-heading'):document.getElementById('sc-save-kept'))?.focus();
    }catch(error){status('Project could not be saved. '+userError(error));}
  }
  function invalidateShare(){
    shareGeneration++;
    if(!shareField.hidden||shareField.value){shareField.value='';shareField.hidden=true;projectMessage.textContent='Project changed. Create a new link for the current applied inputs.';}
  }
  function updateSharedProject(){
    invalidateShare();
    if(restoringProject||!location.hash.startsWith('#site-check?project='))return;
    try{history.replaceState(null,'',SiteProjectState.fragment(projectState()));}catch(_){history.replaceState(null,'','#site-check');}
  }
  async function shareProject(){
    if(dirty){projectMessage.textContent='Run Check site before sharing the changed inputs.';return;}
    const generation=++shareGeneration;
    try{const fragment=await SiteProjectState.shareFragment(projectState()),url=location.href.split('#')[0]+fragment;
      if(generation!==shareGeneration||dirty)return;
      shareField.value=url;shareField.hidden=false;history.replaceState(null,'',fragment);
      let copied=false;try{await navigator.clipboard.writeText(url);copied=true;}catch(_){}
      if(generation!==shareGeneration||dirty)return;
      const basinNote=fragment.includes('climate-inventory-basin-link')?' Opening this link verifies the boundary in the matching basin edition.':'';
      projectMessage.textContent=(copied?'Project link copied.':'Project link ready; select and copy the field.')+(fragment.includes('climate-inventory-huc-link')?' Opening this link retrieves and verifies the USGS boundary. The project file also works offline.':basinNote)+(/^(127\.|localhost$)/.test(location.hostname)||location.protocol==='file:'?' This is a local preview link; it works only where this local app is reachable. Use the project file for another computer.':'');shareField.focus();shareField.select();
    }catch(error){projectMessage.textContent=error.message;}
  }
  async function restoreProject(state,study=null){
    const prompt=unsavedKept?'Open this project and discard the unsaved changes to kept results? Cancel to download the current project first.':
      study&&(dirty||checkedCustomSite||sample||pendingBoundary)?'Open the case and replace your current site and any preview? Cancel to keep working on this site.':'';
    if(prompt && !window.confirm(prompt)){
      projectMessage.textContent='Current project and kept results retained.';updateSharedProject();return false;
    }
    // Confirm before a potentially expensive basin check. A later edit invalidates this import.
    const prepared=state.query.mode==='area'?await screenArea(state.query,projectImportGeneration):null;
    if(state.query.mode==='area'&&!prepared)return false;
    if(study){screeningController?.abort();cancelAreaLookup();}
    caseGuide.open=false;
    if(location.hash.startsWith('#site-check?case='))history.replaceState(null,'','#site-check');
    keptChanged(false);
    activeCase=study;
    cancelAvailability();checkOnHazardChoice=false;
    measurementId=state.measurement||'';
    projectEvidence.clear();projectFileSearches.clear();
    keptGeneration++;keptResults=state.keptResults||[];keptFootprints=state.keptFootprints||{};keptLineage=state.keptLineage||null;
    for(const [hash,shape] of Object.entries(keptFootprints))keptShapeHashes.set(shape,hash);
    renderKept();
    projectImportGeneration++;invalidateShare();
    restoringProject=true;
    try{clearProviderState();hazardFilter=state.hazard;compareAllDatasets=hazardFilter==='';catalog.open=false;clearFilters();selectedId=state.selectedId;explicitSelection=state.selectionMode!=='automatic';setQuery(state.query,study?'case':'project',prepared);selectScopedRecord();
      if(state.speiWindow&&selectedId==='spei_gd_v2')accessOptions.window=state.speiWindow;
      app.setHazardGroup(hazardFilter||'');renderSummary();renderList();renderOverview();renderPanel();}
    finally{restoringProject=false;}
    if(keptResults.length){mapTools.open=false;reveal(keptSection);}
    updateSharedProject();saveRecent();return true;
  }
  async function restoreHash(event){
    const generation=++projectImportGeneration, hash=location.hash;
    if(hash.startsWith('#site-check?case=')){
      const study=caseStudies.find(c=>hash==='#site-check?case='+c.id);
      if(study){
        previewCase(study);caseGuide.open=true;
        requestAnimationFrame(()=>{if(location.hash===hash)reveal(caseSummary);});
      }
      return;
    }
    if(!location.hash.startsWith('#site-check?project='))return;
    try{
      const encoded=location.hash.slice('#site-check?project='.length);
      if(encoded.length>12000)throw Error('This project link is too large. Open a project file instead.');
      const saved=decodeURIComponent(encoded);
      // Returning to the same inputs from another view must not reload an inputs-only link.
      if(event?.oldURL) {
        let current;try{current=SiteProjectState.fragment(projectState());}catch{/* The open project requires a file. */}
        if(hash===current)return;
      }
      screeningController?.abort();cancelAreaLookup();
      const compact=saved.includes('"schema":"climate-inventory-huc-link/1"');
      const basinLink=saved.includes('"schema":"climate-inventory-basin-link/1"');
      if(compact){projectTools.open=true;projectMessage.textContent='Retrieving the shared HUC boundary from USGS…';}
      if(basinLink){projectTools.open=true;projectMessage.textContent='Verifying the shared global basin against its packaged edition…';}
      const project=await SiteProjectState.openLink(saved,[...byId.keys()],data.hazard_groups.map(g=>g.id));
      if(generation!==projectImportGeneration||location.hash!==hash)return;
      if(!await restoreProject(project))return;
      if(compact) projectMessage.textContent='Shared USGS boundary retrieved and verified.';
      if(basinLink) projectMessage.textContent='Shared global basin edition and geometry verified.';
      // A shared project is already screened. Bring the saved choice into view.
      if(hazardFilter!==null && !keptResults.length){
        const applied=location.hash;
        requestAnimationFrame(()=>{
          if(location.hash===applied && !dirty)reveal(explicitSelection?panel:overview,'instant');
        });
      }
    }
    catch(error){if(generation!==projectImportGeneration||location.hash!==hash)return;projectMessage.textContent='Project link could not open. '+error.message+' Open the downloaded project file to work offline.';projectTools.open=true;}
  }
  function readRecent(){try{const value=JSON.parse(localStorage.getItem(recentKey)||'null');return value?.enabled&&Array.isArray(value.projects)?value:null;}catch(_){return null;}}
  function loadRecent(){
    const state=readRecent();remember.checked=!!state;
    recentSelect.replaceChildren(node('option',{value:''},'Choose a recent project…'));
    for(const [i,item]of (state?.projects||[]).slice(0,5).entries()){
      try{
        const checked=SiteProjectState.validate(item,[...byId.keys()],data.hazard_groups.map(g=>g.id));
        const scope=checked.speiWindow?'SPEI · '+checked.speiWindow+' days':SiteShortlist.measurement(checked.hazard,checked.measurement)?.[1];
        const product=shortNames[checked.selectedId]||byId.get(checked.selectedId).product_name;
        recentSelect.append(node('option',{value:i},[scope,siteLabel(checked.query),dateRange(checked.query),product].filter(Boolean).join(' · ')));
      }catch(_){projectMessage.textContent='A stored project is invalid and was skipped. Clear recent projects to remove it.';}
    }
  }
  function saveRecent(optIn=false){
    if(restoringProject||(dirty&&!optIn)||!remember.checked)return;
    try{
      const state=readRecent();
      // A second tab may have cleared storage before its storage event arrives.
      if(!state&&!optIn){loadRecent();return;}
      const current=projectState(),existing=state?.projects||[],key=SiteProjectState.key(current);
      const projects=dirty?existing:[current,...existing.filter(s=>{try{return SiteProjectState.key(s)!==key;}catch(_){return false;}})].slice(0,5),value=JSON.stringify({enabled:true,projects});
      if(new TextEncoder().encode(value).length>2*1024*1024)throw Error('These boundaries exceed the 2 MB recent-project limit. Download a project file instead.');
      localStorage.setItem(recentKey,value);loadRecent();
    }catch(error){projectMessage.textContent='Recent project could not be saved: '+error.message;}
  }
  function clearRecent(){try{localStorage.removeItem(recentKey);remember.checked=false;loadRecent();projectMessage.textContent='Recent projects cleared on this browser.';}catch(_){projectMessage.textContent='Browser storage is unavailable.';}}
  async function openRecent(){
    if(recentSelect.value==='')return;
    screeningController?.abort();
    const generation=++projectImportGeneration;
    try{const item=readRecent()?.projects[Number(recentSelect.value)];const state=await SiteProjectState.openFile(JSON.stringify(item),[...byId.keys()],data.hazard_groups.map(g=>g.id));if(generation!==projectImportGeneration)return;if(await restoreProject(state))projectMessage.textContent='Recent project opened. '+boundaryReopenNote(state);}catch(error){if(generation===projectImportGeneration)projectMessage.textContent='Saved project could not open: '+error.message;}
  }
  function statusGroup(result){
    if(result.status==='excluded')return {key:'outside',icon:'×',label:'Outside'};
    if(result.status==='possible')return {key:'fit',icon:'✓',label:'Potential fit'};
    if(SiteShortlist.isObservationLookup(result,rules[result.productId]))return {key:'find',icon:'⌖',label:'Find observations'};
    return {key:'check',icon:'?',label:'Check support'};
  }
  function scopedResults() {
    if (hazardFilter === null) return [];
    const group = data.hazard_groups.find(g => g.id === hazardFilter);
    const choice=SiteShortlist.measurement(hazardFilter,measurementId);
    return group ? results.filter(r => group.products.includes(r.productId)||choice?.[2].includes(r.productId)) : results;
  }
  function shortRegionalRain(scoped) {
    // A project shorter than even February benefits from short accumulation
    // intervals. Use the regional analysis only within its checked catalog span.
    if(hazardFilter!=='precipitation'||Date.parse(query.end)-Date.parse(query.start)>=27*86400000)return false;
    const stage=scoped.find(r=>r.productId==='stage_iv');
    return stage?.status==='possible'&&stage.spatialRelation==='within'&&stage.temporalSegments?.every(s=>s.kind==='documented');
  }
  function shortlistDetails(scoped) {
    return SiteShortlist.rankDetails(scoped,{byId,rules,query,evidence:projectEvidence,hazard:hazardFilter,measurementId,
      offshore:results.some(r=>r.landCheck?.land===false),regionalRain:shortRegionalRain(scoped),limit:shortlistLimit});
  }
  function shortlistIds(scoped) {return shortlistDetails(scoped).ids;}
  function screeningScope(scoped) {
    const group=data.hazard_groups.find(g=>g.id===hazardFilter);
    const total=scoped.length+' datasets screened';
    if(!group)return total+' across all hazard groups';
    const inGroup=scoped.filter(r=>group.products.includes(r.productId)).length;
    const extra=scoped.length-inGroup;
    return extra?total+' ('+inGroup+' in '+group.label+' and '+extra+' additional for the requested measurement)':total+' in '+group.label;
  }
  function shortlistDescription(ranking,choice) {
    const shown=ranking.ids.size,eligible=ranking.eligibleCount;
    const count=shown===eligible?String(shown):shown+' of '+eligible;
    const label=choice?' for “'+choice[1]+'”':'';
    const catalog=choice&&ranking.catalogCount!==eligible?' ('+ranking.catalogCount+' cataloged for this measurement)':'';
    return count+' eligible starting '+(eligible===1?'point':'points')+label+catalog;
  }
  function hasSelectedDataset(picks) {return explicitSelection||(picks||shortlistIds(scopedResults())).has(selectedId);}
  function measurementFitNote() {
    const choice=measurementChoice(),series=sample?.series?.[activeSeries],keys=scopedPreviewKeys();
    const notes=[];
    if(choice&&!choice[2].includes(selectedId))notes.push('Opened for comparison. This dataset is outside the catalog shortlist for “'+choice[1]+'”.');
    if(series&&keys&&!keys.includes(series.key))notes.push('The displayed variable is '+series.label+' ('+series.key+'). The project requests '+(choice?.[1]||stationHazard())+'.');
    return notes.join(' ');
  }
  function evidenceFor(id) {return measurementId==='annual-peak'&&id==='usgs_streamflow'?undefined:projectEvidence.get(SiteShortlist.key(id,hazardFilter,measurementId));}
  function rememberEvidence(id,scope,value,requests=[]) {
    if (!value) return;
    const key=SiteShortlist.key(id,scope.hazard,scope.measurement), old=projectEvidence.get(key);
    if (old?.level===3 && value.level<3 || old && value.level===0 && old.level!==0 && !(old.coverage&&value.coverage)) return;
    projectEvidence.set(key,{...value,checkedAt:value.checkedAt??(value.savedPreview?null:new Date().toISOString()),source:requests.at(-1)?.url || byId.get(id).documentation_url});
  }
  function recordPreview(id,response,scope,savedPreview=false) {
    const variable=scope.measurement==='daily-rain'?'precipitation':scope.hazard;
    const evidence=SiteShortlist.previewEvidence(id,variable,response);
    if(evidence)rememberEvidence(id,scope,{...evidence,checkedAt:response.requests?.at(-1)?.retrievedAt||response.provenance?.retrievedAt,
      ...(savedPreview?{savedPreview:true,label:'Saved preview · '+evidence.label}:{})},response.requests);
  }
  function recordStations(id,response,scope,save=rememberEvidence) {
    const variable=scope.measurement==='daily-rain'?'precipitation':scope.hazard;
    const evidence=SiteShortlist.stationEvidence(id,variable,response,query);
    if(evidence.coverage.emptyDirectory)evidence.searchedRecordsTotal=response.searchedRecordsTotal??response.searchedRecords??null;
    save(id,scope,evidence,response.requests);
  }
  function cancelAvailability() {availabilityController?.abort();availabilityController=null;}
  function searchableSources(scoped) {
    return scoped.filter(r=>r.status!=='excluded' && r.networkInScope!==false &&
      (supported.has(r.productId)||['cmr','stac'].includes(data.access.profiles[r.productId]?.strategy)));
  }
  function checkSubmittedAvailability() {
    checkOnHazardChoice=false;
    if(location.protocol==='file:' || !navigator.onLine || !hazardFilter || pendingBoundary || availabilityController || grdc.catalogue) return;
    const scoped=scopedResults(), recommended=shortlistIds(scoped);
    const sources=searchableSources(scoped).filter(r=>recommended.has(r.productId)||supported.has(r.productId));
    if(sources.length) checkAvailability(sources);
  }
  async function checkAvailability(scoped) {
    if (availabilityController) {cancelAvailability();refreshAvailabilitySelection();return;}
    if (dirty || !hazardFilter) return;
    const run=new AbortController(),scope=evidenceScope();availabilityController=run;
    // Publish completed replies with the visible ranking. Cancelling retains replies received so far.
    const completed=[],initialEvidence=new Map(projectEvidence);
    const collect=(...entry)=>completed.push(entry);
    const publish=()=>{
      for(const entry of completed){
        // An explicit check can finish while another provider is still loading.
        const key=SiteShortlist.key(entry[0],scope.hazard,scope.measurement);
        if(projectEvidence.get(key)===initialEvidence.get(key))rememberEvidence(...entry);
      }
      completed.length=0;
    };
    run.signal.addEventListener('abort',publish,{once:true});
    const queue=searchableSources(scoped).map(r=>r.productId);
    const started=document.getElementById('sc-check-availability');
    if(started)started.textContent='Cancel availability check';
    const checkNext=async()=>{
      while(queue.length&&!run.signal.aborted){
        const id=queue.shift(), options={signal:run.signal,pageBudget:1};
        try{
          if(supported.has(id)){
            const response=await SiteProviders.discover(id,query,options);
            if(!run.signal.aborted) recordStations(id,response,scope,collect);
          }else{
            const response=await SiteAccess.discover(id,query,options);
            if(!run.signal.aborted) collect(id,scope,SiteShortlist.fileEvidence(accessProfile(id),response,query),response.requests);
          }
        }catch(error){
          if(!run.signal.aborted){
            const coverage=supported.has(id)?SiteShortlist.stationSummary(id,scope.hazard,{stations:[],complete:false,error},query):null;
            collect(id,scope,{level:0,label:'Check unavailable',detail:userError(error),...(coverage?{coverage}:{})});
          }
        }
      }
    };
    await Promise.all([checkNext(),checkNext()]);
    function showResults(){
      if(run.signal.aborted)return;
      // Let a press on the current row finish before moving that row in the ranking.
      if(overview.querySelector('.sc-matrix-row:active')){requestAnimationFrame(showResults);return;}
      publish();
      availabilityController=null;
      const focusedRow=document.activeElement?.dataset.overviewProduct;
      refreshAvailabilitySelection();
      if(focusedRow)(overview.querySelector('[data-overview-product="'+focusedRow+'"]:not([hidden])')||overview).focus({preventScroll:true});
      announce.textContent='Availability check complete. '+(evidenceFor('ghcn_daily')?.coverage?.emptyDirectory?
        'The NOAA response was empty. GHCN-Daily coverage remains unresolved.':'The shortlist reflects the provider results.');
    }
    showResults();
  }
  function refreshAvailabilitySelection() {
    const previousId=selectedId,hadDetail=!!panel.querySelector('.sc-detail-head');
    selectScopedRecord();renderOverview(true);
    if(!explicitSelection&&(previousId!==selectedId||hadDetail!==hasSelectedDataset())||
      selectedId==='ghcn_daily'&&!discovery&&!sample&&hadDetail)renderPanel();
  }
  function renderHazardChoice() {
    const chosen = hazardFilter !== null;
    appliedSite.textContent=(dirty?'Inputs changed. Run Check site to update these results. Last check · ':'Checked location · ')+siteLabel(query);
    appliedSite.classList.toggle('sc-stale',dirty);
    const applied=!dirty&&results.length>0;
    const toReview=new Set(results.filter(r=>r.status!=='excluded'&&r.networkInScope!==false).map(r=>r.productId));
    hazardCountNote.textContent=applied?'Counts show catalog matches for your dates and area. Station coverage and files need a provider check.':'Catalog totals. Submit the project to update the counts.';
    for(const [i,tile] of Array.from(hazardTiles.children).entries()){
      const g=data.hazard_groups[i], matched=g.products.filter(id=>toReview.has(id)), count=matched.length;
      const total=g.products.length;
      tile.querySelector('small').textContent=applied?count+' of '+total:total+' total';
      tile.title=applied?(count?'Counted for this project: '+matched.map(id=>byId.get(id).product_name).join(' · '):'No catalog matches for this project'):'';
      tile.setAttribute('aria-description',applied?count+' of '+total+' catalog sources to review for the submitted project':total+' sources in the catalog. Submit the edited project to update counts.');
      tile.setAttribute('aria-pressed',String(g.id===hazardFilter));
    }
    allDatasets.setAttribute('aria-pressed', String(hazardFilter === ''));
    hazardMessage.textContent = chosen ? screeningScope(scopedResults()) : '';
    hazardMessage.classList.toggle('visually-hidden',chosen);
    catalogToggle.textContent='Browse or filter '+scopedResults().length+' sources';
    for (const section of [summary, guide, overview, workspace, bottom]) section.hidden = !chosen;
    for (const control of [summaryExport,briefExport,scopedExport]) control.disabled = dirty || !chosen;
    resultsJump.hidden = dirty || !!pendingBoundary || !!boundaryCheckError || !chosen;
  }
  function selectScopedRecord() {
    const scoped = scopedResults();
    if (!scoped.length)return;
    if (!explicitSelection || !scoped.some(r => r.productId === selectedId)) {
      explicitSelection=false;
      const picks=shortlistIds(scoped);
      const id=picks.values().next().value||scoped[0].productId;
      if(id===selectedId)return;
      clearProviderState();
      selectedId=id;
    }
  }
  function chooseHazard(value, syncInventory = true) {
    if (value !== null && value !== '' && !data.hazard_groups.some(g => g.id === value)) return;
    if (hazardFilter === value) return;
    cancelAvailability();projectImportGeneration++; invalidateShare(); hazardFilter = value; measurementId='';compareAllDatasets = value === '';catalog.open=false;
    selectScopedRecord();
    if(selectedId==='hadex3'&&accessOptions.indexFile&&!accessProfile(selectedId,query).options[0].choices.some(c=>c.value===accessOptions.indexFile))clearAccessState();
    alignGhcnPreview(); clearFilters(); renderOverview(); renderPanel();
    if (syncInventory) app.setHazardGroup(value || '');
    if(value && checkOnHazardChoice && syncInventory && !dirty) checkSubmittedAvailability();
    updateSharedProject(); saveRecent();
    if(syncInventory&&value!==null&&!dirty&&window.matchMedia('(max-width: 850px)').matches)reveal(overview);
  }
  function includeProduct(id) {
    if (scopedResults().some(r => r.productId === id)) return;
    cancelAvailability();
    const inventoryGroup = data.hazard_groups.find(g => g.id === app.getHazardGroup() && g.products.includes(id));
    hazardFilter = (inventoryGroup || data.hazard_groups.find(g => g.products.includes(id)))?.id || '';
    measurementId='';
    compareAllDatasets = hazardFilter === '';
    app.setHazardGroup(hazardFilter); renderSummary();
  }
  function matrixDates(result, dates) {
    if (result.spatialRelation === 'outside') return 'Outside geographic coverage';
    const observation=evidenceFor(result.productId);
    if(observation?.observationDays?.length) {
      const count=observation.observationDays.length, total=(Date.parse(query.end)-Date.parse(query.start))/86400000+1;
      const kind=result.productId==='ghcn_daily'?(observation.savedPreview?'saved quantified':'quantified'):observation.savedPreview?'saved':'returned';
      return count+' of '+total+' project '+(total===1?'day':'days')+' with '+kind+' values at '+observation.stationId;
    }
    if(observation?.coverage){
      const c=observation.coverage;
      if(c.matching)return (result.productId==='grdc_discharge'?'Listed years':'Listed dates')+' overlap at '+c.matching+(c.matching===1?' station':' stations')+(c.unresolved?' · '+c.unresolved+' unresolved':'');
      if(!c.complete||c.unresolved)return 'Station dates unresolved';
      return c.total?'No matching period listed':'No station dates to check';
    }
    const segments = result.temporalSegments || [];
    if (!segments.length) return 'Dates not assessed';
    const time=rules[result.productId]?.time;
    const scheduled=time?.publication_policy && !time.known_through && !time.index_reference;
    const meaning = kind => kind === 'documented' ? (scheduled?'within nominal release period':'documented') : kind === 'outside' ? 'outside documented dates' : 'to check';
    if (segments.length === 1) {
      const kind = segments[0].kind;
      if(result.temporalResolution==='monthly_solution')return kind==='documented'?'Monthly solution coverage documented':kind==='outside'?'No documented monthly solution':'Monthly solutions need checking';
      return kind === 'documented' ? (scheduled?'Within nominal release period':'Full period documented') : kind === 'outside' ? 'No documented date overlap' : 'Dates need checking';
    }
    if(result.temporalResolution==='monthly_solution'){
      const month=new Intl.DateTimeFormat('en-US',{month:'short',year:'numeric',timeZone:'UTC'});
      const months=d=>{const date=new Date(d);return 12*date.getUTCFullYear()+date.getUTCMonth();};
      const describe=kind=>kind==='documented'?'with solutions':kind==='outside'?'without documented solutions':'to check';
      if(segments.length<=3)return segments.map(s=>month.formatRange(Date.parse(s.start),Date.parse(s.end))+' '+describe(s.kind)).join(' · ');
      const counts=new Map();
      for(const s of segments){const label=describe(s.kind);counts.set(label,(counts.get(label)||0)+months(s.end)-months(s.start)+1);}
      return [...counts].map(([label,n])=>n+' solution '+(n===1?'month ':'months ')+label).join(' · ');
    }
    if (segments.length === 2) return segments.map(segment => {
      const first = Date.parse(segment.start), last = Date.parse(segment.end);
      return dates.formatRange(first, last).replace(/\s*–\s*/g,'–') + ' ' + meaning(segment.kind);
    }).join(' · ');
    const counts = new Map();
    for (const segment of segments) {
      const label = meaning(segment.kind), days = (Date.parse(segment.end) - Date.parse(segment.start)) / 86400000 + 1;
      counts.set(label, (counts.get(label) || 0) + days);
    }
    return [...counts].map(([label, days]) => days + (days === 1 ? ' day ' : ' days ') + label).join(' · ');
  }
  function providerNotes(notes){
    return node('dl',{class:'sc-provider-notes'},notes.map(([name,text])=>node('div',{},node('dt',{},name),node('dd',{},text))));
  }
  function measurementGuide(choice){
    if(!choice)return null;
    const guidance=SiteShortlist.rainGuide(hazardFilter,measurementId);
    const key=hazardFilter+'/'+measurementId;
    const expanded=overview.querySelector('.sc-measure-guide details[open]')?.dataset.guide===key;
    return node('div',{class:'sc-measure-guide'},
      node('p',{class:'sc-reading-lead',id:'sc-measure-note'},guidance?.lead||choice[3]),
      guidance?node('details',{'data-guide':key,open:expanded?'':undefined},
        node('summary',{},'How to read each source'),providerNotes(guidance.notes)):null);
  }
  function renderOverview(refreshResults=false){
    const scoped = scopedResults();
    if (!scoped.length) {overview.replaceChildren();return;}
    const families = [
      ['fit','Potential fit','Inspect the files for the part of your project that overlaps.'],
      ['find','Find observations','Find a station, event or satellite pass and check its observations.'],
      ['check','Check support','Verify the dates, variable, archive or scenario identified in the record.'],
      ['outside','Outside','The project falls outside the documented dates or geographic extent.']
    ];
    guideGroups.replaceChildren(...families.map(([key,name,description])=>node('div',{},node('dt',{},name+' ('+scoped.filter(r=>statusGroup(r).key===key).length+')'),node('dd',{},description))));
    const choice=measurementChoice(),canExpand=scoped.length>shortlistLimit||!!choice, compact=canExpand&&!compareAllDatasets;
    const ranking=shortlistDetails(scoped),picks=ranking.ids,selected=hasSelectedDataset(picks);
    const grid=node('div',{class:'sc-matrix'+(!compact&&scoped.length>16?' sc-matrix-many':''),id:'sc-matrix-results',role:'group','aria-label':compact?'Project dataset shortlist':scoped.length+' dataset screening results in the selected hazard group'});
    const rows=node('div',{class:'sc-matrix-rows'});
    grid.append(node('div',{class:'sc-matrix-head','aria-hidden':'true'},node('span',{},'Dataset'),node('span',{},'Screening result'),node('span',{},'Date coverage')),rows);
    const start=Date.parse(query.start),end=Date.parse(query.end)+86400000,span=end-start;
    const dates=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',timeZone:'UTC',...(query.start.slice(0,4)!==query.end.slice(0,4)?{year:'numeric'}:{})});
    const projectDates=displayDates(query);
    const order={fit:0,find:1,check:2,outside:3};
    const ordered=compact || hazardFilter&&!canExpand?[...picks]:[];
    const position=id=>ordered.includes(id)?ordered.indexOf(id):Infinity;
    for(const result of [...scoped].sort((a,b)=>position(a.productId)-position(b.productId)||order[statusGroup(a).key]-order[statusGroup(b).key]||byId.get(a.productId).product_name.localeCompare(byId.get(b.productId).product_name))){
      const product=byId.get(result.productId),g=statusGroup(result),track=node('span',{class:'sc-matrix-track','aria-hidden':'true'});
      if(result.spatialRelation==='outside')track.classList.add('spatially-excluded');
      for(const segment of result.temporalSegments||[]){
        if(segment.kind==='outside')continue;
        const a=Math.max(start,Date.parse(segment.start)),b=Math.min(end,Date.parse(segment.end)+86400000);if(b<=a)continue;
        track.append(node('span',{class:segment.kind==='documented'?'sc-matrix-bar bounded':'sc-matrix-unchecked',
          'data-start':segment.start,'data-end':segment.end,'data-kind':segment.kind,title:segment.reason,
          style:'left:'+((a-start)/span*100)+'%;width:'+((b-a)/span*100)+'%'}));
      }
      const coverage=matrixDates(result,dates);
      for(const date of evidenceFor(result.productId)?.observationDays||[]) {
        const ms=Date.parse(date);
        if(ms>=start && ms<end) track.append(node('span',{class:'sc-observed-day',title:(result.productId==='ghcn_daily'?'Quantified station value on ':'Station value returned on ')+date,
          'data-day':date,style:'left:'+((ms-start)/span*100)+'%;width:'+(86400000/span*100)+'%'}));
      }
      const label=product.product_name+' · '+result.label+' · '+coverage+(result.notices?.length?' · '+result.notices.join('; '):'');
      const control=button('',()=>{clearFilters();selectProduct(result.productId);reveal(panel);},'sc-matrix-row '+g.key,{'data-overview-product':result.productId,'aria-pressed':String(selected&&result.productId===selectedId),'aria-description':result.notices?.join('. ')||undefined,title:label});
      const rule=rules[result.productId],extras=compact&&explicitSelection&&result.productId===selectedId&&!picks.has(selectedId);
      control.hidden=compact&&!picks.has(result.productId)&&!extras;
      const kind=rule.support_type==='grid'&&rule.domain.kind==='regional'?'Regional grid':supportLabels[rule.support_type];
      const availability=evidenceFor(result.productId);
      const role=[SiteShortlist.publisher(product.provider).name,kind,timeLabels[rule.time_step]].filter(Boolean).join(' · ');
      const resolutionLabels=(result.resolutionChecks||[]).map(c=>c.label).filter(label=>label!==result.label);
      const finding=availability?.coverage?.total?availability.coverage.summary:availability?.label;
      control.append(node('span',{class:'sc-matrix-name'},product.product_name,compact?node('small',{},(extras?'Selected for inspection · ':'')+role):null),node('span',{class:'sc-matrix-status'},[result.label,...resolutionLabels].join(' · '),availability?node('small',{class:'sc-availability-note',title:availability.detail},finding):null),
        node('span',{class:'sc-matrix-period'},track,node('span',{class:'sc-matrix-date-text'},coverage)),node('span',{class:'sc-matrix-arrow','aria-hidden':'true'},'›'));
      rows.append(control);
    }
    const tools=node('div',{class:'sc-matrix-tools'});
    const canCheck=hazardFilter && searchableSources(scoped).length>0;
    if(canCheck) tools.append(button(availabilityController?'Cancel availability check':'Check local availability',()=>checkAvailability(scoped),'btn small',{id:'sc-check-availability',disabled:dirty?'':undefined,title:'Check this group’s searchable public station and file listings. Other sources use catalog coverage.'}));
    if(canExpand){
      const select=node('select',{class:'sc-select',id:'sc-dataset-picker','aria-label':'Choose a dataset from all '+scoped.length+' results'},node('option',{value:''},'Choose from all '+scoped.length+' datasets…'));
      for(const result of [...scoped].sort((a,b)=>byId.get(a.productId).product_name.localeCompare(byId.get(b.productId).product_name)))select.append(node('option',{value:result.productId},byId.get(result.productId).product_name));
      const open=button('Open dataset',()=>{if(select.value){clearFilters();selectProduct(select.value);reveal(panel);}},'btn small');
      open.disabled=true;select.addEventListener('change',()=>{open.disabled=!select.value;});
      const toggle=button(compact?'Compare all '+scoped.length:'Show shortlist',()=>{compareAllDatasets=!compareAllDatasets;renderList();renderOverview();overview.querySelector('.sc-matrix-toggle')?.focus({preventScroll:true});},'btn small sc-matrix-toggle',{'aria-controls':'sc-matrix-results','aria-expanded':String(!compact)});
      tools.append(select,open,toggle);
    }
    const patterns=node('ul',{class:'sc-matrix-legend-items'});
    const datePatterns=[['solid','Documented dates'],['striped','Dates to check'],['blank','Outside documented dates']];
    if(scoped.some(result=>evidenceFor(result.productId)?.observationDays?.length)) datePatterns.push(['observed',evidenceFor('ghcn_daily')?.observationDays?.length?'Quantified station values':'Station values returned']);
    for(const [kind,label] of datePatterns){
      const swatch=node('span',{class:'sc-matrix-track','aria-hidden':'true'});
      if(kind!=='blank')swatch.append(node('span',{class:kind==='striped'?'sc-matrix-unchecked':kind==='observed'?'sc-observed-day':'sc-matrix-bar',style:'left:0;width:100%'}));
      patterns.append(node('li',{'data-pattern':kind},swatch,node('span',{},label)));
    }
    const patternLegend=node('aside',{class:'sc-matrix-legend-box','aria-labelledby':'sc-matrix-legend-title'},
      node('h3',{id:'sc-matrix-legend-title'},'Date bars'),patterns);
    const shortlistText=shortlistDescription(ranking,choice),scopeText=screeningScope(scoped);
    const extra=compact&&explicitSelection&&!picks.has(selectedId)&&scoped.some(r=>r.productId===selectedId);
    const summaryParts=compact?[shortlistText+(extra?' · 1 additional dataset shown for comparison':''),scopeText]:
      ['Showing all '+scopeText,choice?shortlistText:''];
    const resultCounts=()=>node('span',{class:'sc-result-counts'},node('b',{},summaryParts[0]),summaryParts[1]?node('small',{},summaryParts[1]):null);
    let noFit=null;
    if(compact&&!picks.size){
      const volume=measurementId==='design-rain'&&scoped.find(r=>r.productId==='noaa_atlas14_precip_frequency'&&r.label==='Check published PFDS volume');
      const message=volume?'Verify local coverage for “'+choice[1]+'”. '+volume.reasons[0]+' Choose NOAA Atlas 14 above for details.':
        measurementId==='measured-swe'?snotelSummary(accessProfile('nrcs_snotel_daily_swe',query).stationDirectory).summary+' Open SNOTEL to review station dates or choose modelled snow water equivalent.':
        choice?'No direct candidate for “'+choice[1]+'” in this footprint and period. Compare all datasets to inspect the coverage findings.':
        'No starting point identified for these dates and location. You can still open any record.';
      noFit=p(message,'sc-matrix-empty');
    }
    if(refreshResults && overview.querySelector('#sc-matrix-results')){
      // Keep the picker and its Open button attached while the user operates them.
      overview.querySelector('.sc-result-counts').replaceWith(resultCounts());
      const checkButton=overview.querySelector('#sc-check-availability');
      if(checkButton)checkButton.textContent='Check local availability';
      overview.querySelector('.sc-matrix-empty')?.remove();
      if(noFit)overview.querySelector('.sc-matrix-legend-box').before(noFit);
      overview.querySelector('#sc-matrix-results').replaceWith(grid);
      return;
    }
    const choices=SiteShortlist.measurements[hazardFilter];
    let measurementControl=null;
    if(choices){
      const select=node('select',{class:'sc-select',id:'sc-measurement'},node('option',{value:''},'All measurements'),
        choices.map(([id,label])=>node('option',{value:id},label)));
      select.value=measurementId;
      select.addEventListener('change',()=>{
        if(accessOptions.mrmsField!==undefined&&(measurementId==='daily-rain')!==(select.value==='daily-rain'))clearAccessState();
        projectImportGeneration++;cancelAvailability();measurementId=select.value;explicitSelection=false;compareAllDatasets=false;
        selectScopedRecord();alignGhcnPreview();renderSummary();renderOverview();renderPanel();updateSharedProject();saveRecent();
        document.getElementById('sc-measurement')?.focus({preventScroll:true});
      });
      if(choice)select.setAttribute('aria-describedby','sc-measure-note');
      measurementControl=node('div',{class:'sc-measurement'},node('div',{class:'sc-field'},node('label',{for:select.id},'What do you need to measure?'),select),measurementGuide(choice));
    }
    const range=query.mode==='area'?(query.bufferKm||0)+' km outside buffer':query.radiusKm+' km search radius';
    overview.replaceChildren(node('div',{class:'sc-overview-heading'},
      node('div',{},node('h2',{id:'sc-overview-title'},compact?'Dataset shortlist':'Dataset coverage matrix'),
        appliedSite,node('div',{class:'sc-project-line'},node('strong',{},projectDates),node('small',{},range),editSite)),resultCounts()),measurementControl||'',
      ...(canExpand||canCheck?[tools]:[]),...(noFit?[noFit]:[]),patternLegend,grid,
      p('Date bars show catalog coverage. Check the provider for actual records and gaps.','sc-matrix-explainer'),guide);
  }

  function numberInput(id) {const value = document.getElementById(id)?.value.trim(); return value === undefined || value === '' ? NaN : Number(value);}
  function resetPeriod() {
    periodSelect.value = 'dates'; periodCount.hidden = true; periodError = '';
    document.getElementById('sc-past-days').removeAttribute('aria-invalid');
    periodNote.classList.remove('sc-period-invalid');
    periodNote.textContent = 'Shortcuts end yesterday (UTC). Reporting days vary. Recent data may be delayed or provisional.';
  }
  function applyRecentPeriod() {
    if (periodSelect.value === 'dates') {resetPeriod();updateCheckGuidance();return;}
    periodCount.hidden = periodSelect.value !== 'days';
    const days = periodSelect.value === 'days' ? numberInput('sc-past-days') : Number(periodSelect.value);
    const end = new Date(); end.setUTCHours(0, 0, 0, 0); end.setUTCDate(end.getUTCDate() - 1);
    const start = new Date(end); start.setUTCDate(start.getUTCDate() - days + 1);
    periodError = !Number.isSafeInteger(days) || days < 1 ? 'Enter a positive whole number of days.'
      : !Number.isFinite(start.getTime()) || start.getUTCFullYear() < 1 ? 'The day count would go before 0001-01-01. Choose a shorter period.' : '';
    document.getElementById('sc-past-days').setAttribute('aria-invalid', String(!!periodError));
    periodNote.classList.toggle('sc-period-invalid', !!periodError);
    if (periodError) periodNote.textContent = periodError;
    else {
      document.getElementById('sc-start').value = start.toISOString().slice(0, 10);
      document.getElementById('sc-end').value = end.toISOString().slice(0, 10);
      periodNote.textContent = days + (days === 1 ? ' calendar day' : ' calendar days') + ', ending ' + end.toISOString().slice(0, 10) + ' (yesterday UTC when selected). Dates stay fixed. Provider reporting days vary; recent data may be delayed or provisional.';
    }
    markDirty();
  }
  function draftQuery() {
    const period = {start: document.getElementById('sc-start').value, end: document.getElementById('sc-end').value};
    return draftMode === 'area' ? {mode: 'area', geometry: draftArea?.geometry || null, areaName: draftArea?.name || '', areaSource: draftArea?.source || null, bufferKm: draftBufferKm, ...period} : {mode: 'point', lat: draftPoint.lat, lon: draftPoint.lon, radiusKm: draftPoint.radiusKm, ...period};
  }
  function draftErrors(draft) {
    const errors=SiteScreening.validate(draft);
    if(mapContainer.classList.contains('sc-map-picking'))errors.unshift('Finish the location selection on the map before checking the site.');
    else if(rectangleEdited)errors.unshift('Select Use rectangle to apply the edited corners.');
    if(periodError)errors.unshift(periodError);
    return errors;
  }
  function clearDraftErrors(){
    inputError.hidden=true;dateCorrections.hidden=true;
    for(const el of form.querySelectorAll('[aria-errormessage="sc-project-errors"]')){
      el.removeAttribute('aria-errormessage');
      if(el.id!=='sc-past-days'||!periodError)el.removeAttribute('aria-invalid');
    }
  }
  function showDraftErrors(next,errors){
    clearDraftErrors();
    inputError.replaceChildren(node('ul',{},errors.map(error=>node('li',{},error))));
    inputError.hidden=false;
    const invalid=[...form.querySelectorAll('.sc-query-grid input')].filter(el=>!el.validity.valid);
    const today=new Date().toISOString().slice(0,10);
    if(next.start>today)invalid.push(document.getElementById('sc-start'));
    if(next.end>today)invalid.push(document.getElementById('sc-end'));
    const reversed=next.end&&next.start>next.end;
    if(reversed)invalid.push(document.getElementById('sc-start'),document.getElementById('sc-end'));
    if(periodError)invalid.unshift(document.getElementById('sc-past-days'));
    for(const el of invalid){
      el.setAttribute('aria-invalid','true');
      el.setAttribute('aria-errormessage',inputError.id);
    }
    if(reversed){
      dateCorrections.hidden=false;
      inputError.focus({preventScroll:true});
      inputError.scrollIntoView({block:'center'});
      return;
    }
    const target=invalid[0]||(rectangleEdited?document.getElementById('sc-apply-rectangle'):next.mode==='area'&&!next.geometry?areaMethod:null);
    if(!target){reveal(inputError);return;}
    if(!invalid.length)mapTools.open=true;
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'center'});
  }
  function updateCheckGuidance() {
    const screening=runSite.hasAttribute('aria-busy');
    projectLinkButton.disabled=projectSaveButton.disabled=screening;
    const keptSave=document.getElementById('sc-save-kept');if(keptSave)keptSave.disabled=screening;
    const requested=!!pendingBoundary?.requested;
    runSite.disabled=screening || requested;
    resultsJump.hidden=dirty || !!pendingBoundary || !!boundaryCheckError || hazardFilter===null;
    let label='Check site →',ready=false,message=boundaryCheckError;
    if(screening){
      label='Screening footprint…';
    }else if(pendingBoundary){
      label=requested?'Check requested':'Check when ready →';
      message=requested?'Your check will run when '+pendingBoundary.name+' is ready.':'Loading '+pendingBoundary.name+'…';
    }else if(!message && dirty){
      const [issue]=draftErrors(draftQuery());
      ready=!issue;
      message=issue||'Ready to check '+(draftMode==='area'?draftArea.name:'this point')+'.';
    }
    if(runSite.textContent!==label)runSite.textContent=label;
    checkActions.classList.toggle('sc-ready',ready);
    checkActions.classList.toggle('sc-loading-boundary',!!pendingBoundary);
    checkActions.classList.toggle('sc-boundary-error',!!boundaryCheckError);
    if(checkGuidance.textContent!==message)checkGuidance.textContent=message;
  }
  function markDirty() {
    screeningController?.abort();
    cancelAvailability();
    if(pendingBoundary)pendingBoundary.requested=false;
    boundaryCheckError='';
    projectImportGeneration++;invalidateShare();
    dirty = true; updateCheckGuidance(); resultsJump.hidden = true; clearDraftErrors();
    const check=document.getElementById('sc-check-availability');if(check)check.disabled=true;
    renderHazardChoice();
    for (const control of [summaryExport,briefExport,scopedExport]) control.disabled = true;
    cancelPending(); cancelAccessPending(); mapApi?.cancelDrawing(); mapApi?.setStations([], ''); renderPanel();
  }
  function renderGeometryControls() {
    modeSelect.value = draftMode; pointHelp.hidden = draftMode === 'area'; areaControls.hidden = draftMode !== 'area';
    if (draftMode === 'point') {
      locationFields.replaceChildren(field('sc-lat', 'Latitude', 'number', Number.isFinite(draftPoint.lat) ? draftPoint.lat : '', {min: -90, max: 90, step: 'any', inputmode: 'decimal'}), field('sc-lon', 'Longitude', 'number', Number.isFinite(draftPoint.lon) ? draftPoint.lon : '', {min: -180, max: 180, step: 'any', inputmode: 'decimal'}));
      rangeField.replaceChildren(node('label', {for: 'sc-radius'}, 'Search radius · km'), node('input', {id: 'sc-radius', type: 'number', min: 0, max:SiteGeometry.limits.maxRadiusKm, step: 'any', value: draftPoint.radiusKm, required: '', 'aria-describedby':'sc-query-hint'}));
      updateRadiusHint();
    } else {
      const areaNameButton = button(draftArea?.name || 'Choose a footprint below', () => {areaMethod.focus(); areaControls.scrollIntoView({block: 'nearest'});}, 'sc-area-name');
      locationFields.replaceChildren(node('div', {class: 'sc-field sc-area-name-field'}, node('span', {class: 'sc-label'}, 'Selected project area'), areaNameButton));
      const buffer=rangeField.querySelector('#sc-buffer');
      if(!buffer)rangeField.replaceChildren(node('label', {for: 'sc-buffer'}, 'Outside buffer · km'), node('input', {id: 'sc-buffer', type: 'number', min: 0, max:SiteGeometry.limits.maxRadiusKm, step: 'any', value: draftBufferKm, required: ''}));
      else if(!Object.is(buffer.valueAsNumber,draftBufferKm))buffer.value=Number.isFinite(draftBufferKm)?draftBufferKm:'';
      queryHint.textContent = 'The buffer extends station and proximity searches. Grid coverage uses the original footprint.';
    }
    areaSelection.replaceChildren();
    if (draftArea) {
      const source = draftArea.source || {};
      const sourceLabel=source.name || ({'entered-rectangle':'Rectangle entered by coordinates','drawn-rectangle':'Rectangle drawn on the map',
        'user-upload':'Uploaded polygon','project-link':'Boundary supplied by the shared project','user-provided':'User-supplied boundary',
        'global-basin':source.layer==='mrb'?'GRDC major basin reported by the project':'BasinATLAS local sub-basin reported by the project'})[source.kind] || 'Project boundary';
      areaSelection.append(node('strong', {}, draftArea.name), p('Accepted ' + draftArea.geometry.type + (source.generalized && /^huc(2|4|6|8|10|12)$/.test(source.kind) ? ' · provider-generalized boundary' : ' · no silent simplification'), 'sc-area-help'));
      if (/^huc(2|4|6|8|10|12)$/.test(source.kind)) {
        areaSelection.append(p(source.processing,'sc-area-help'),link(source.fullGeometryUrl,'Full USGS boundary (GeoJSON) ↗'));
      }
      if (source.kind==='user-upload'){
        const [w,s,e,n]=turf.bbox(draftArea.geometry);
        areaSelection.append(p('Uploaded extent: longitude '+w.toFixed(3)+'° to '+e.toFixed(3)+'°, latitude '+s.toFixed(3)+'° to '+n.toFixed(3)+'°. Confirm the footprint on the map.'+(n < -60?' This footprint is south of 60°S. If unexpected, check longitude/latitude order in the file.':''),'sc-area-help'));
        if(source.processing)areaSelection.append(p(source.processing,'sc-area-help'));
      }
      if (['state','county','place'].includes(source.kind) && /Split provider rings/.test(source.processing||'')) areaSelection.append(p(source.processing,'sc-area-help'));
      if(source.kind==='global-basin'){
        const areaValue=v=>Number.isFinite(v)?v.toLocaleString(undefined,{maximumFractionDigits:1})+' km²':'Unavailable';
        areaSelection.append(p(source.layer==='mrb'?'Provider basin area · '+areaValue(source.providerAreaKm2):
          'Provider local area · '+areaValue(source.providerAreaKm2)+' · upstream at the unit outlet · '+areaValue(source.fields.UP_AREA),'sc-area-help'));
        const areaDifference=SiteGlobalBasins.areaDifference(source);
        if(areaDifference)areaSelection.append(p(areaDifference,'sc-callout'));
        areaSelection.append(node('details',{class:'sc-disclosure'},node('summary',{},'Basin identifiers, areas and preparation'),
            node('dl',{class:'sc-facts'},SiteGlobalBasins.facts(source).map(([k,v])=>fact(k,String(v??'Unavailable')))),
            node('a',{href:'basins/v1/NOTICE.txt',target:'_blank',rel:'noopener'},'Basin source acknowledgments and terms')));
      }
      if (source.note) areaSelection.append(p(source.note,'sc-callout'));
      if (source.url) areaSelection.append(link(source.url, 'Boundary source ↗'));
      else areaSelection.append(node('span', {}, sourceLabel));
      if (source.vintage) areaSelection.append(node('span', {}, ' · ' + source.vintage));
      areaSelection.append(node('details', {class: 'sc-disclosure'}, node('summary', {}, 'Boundary source and precision'),
        node('dl', {class: 'sc-facts'}, fact('Provider / dataset', [source.provider, source.dataset].filter(Boolean).join(' · ') || sourceLabel), fact('Represented vintage', source.vintage || source.boundaryYearRepresented), fact('Upstream source', Array.isArray(source.boundarySource) ? source.boundarySource.join('; ') : source.boundarySource || source.name), fact('Boundary licence', source.boundaryLicense || 'See source terms')),
        p('Provider boundaries can be generalized or represent an older year. They are not uniformly survey-grade.', ''), source.processing && !/altitude/i.test(source.processing) ? p(source.processing, '') : null, source.terms ? link(source.terms, 'Boundary terms ↗') : null));
    }
  }
  function updateDraftMap(fit = false) {
    const draft = draftQuery(), errors = window.SiteGeometry.validate(draft);
    if (errors.length) {mapState.textContent = 'Map retains last valid geometry'; return;}
    mapState.textContent = dirty ? 'Draft geometry · run Check site' : 'Submitted geometry';
    mapNotice.textContent = draft.mode === 'area' && draft.bufferKm > 0 ? 'Amber buffer outline is approximate; eligibility uses distance to the actual polygon boundary.' : '';
    mapApi?.setQuery(draft); if (fit) mapApi?.fit();
  }
  function updateRadiusHint() {
    queryHint.id='sc-query-hint';
    queryHint.textContent=draftPoint.radiusKm>=1000?'Wide station search ('+draftPoint.radiusKm.toLocaleString()+' km). Distant stations can enter the results and provider listings may be incomplete. Some coastal, event and satellite checks also use the radius.':'WGS84 · Use negative values for west and south. The radius applies to stations and selected proximity checks.';
  }
  function geometryError(message) {clearDraftErrors();inputError.replaceChildren(node('p', {}, message)); inputError.hidden = false; announce.textContent = message;}
  function acceptArea(area,loadToken) {
    const geometry = window.SiteGeometry.normalize(area.geometry);
    const requested=loadToken===areaGeneration && pendingBoundary?.requested;
    rectangleEdited=false;cancelAreaLookup(); draftArea = {name: area.name || 'Project area', geometry, source: area.source || {kind: 'user-provided'}}; draftMode = 'area';
    renderGeometryControls(); markDirty(); updateDraftMap(true);
    if(requested){
      const token=areaGeneration, generation=projectImportGeneration;
      queueMicrotask(()=>{if(token===areaGeneration && generation===projectImportGeneration)form.requestSubmit(runSite);});
    }
  }
  function useRectangle(origin = 'entered') {
    try {
      const west = numberInput('sc-west'), south = numberInput('sc-south'), east = numberInput('sc-east'), north = numberInput('sc-north');
      const geometry = window.SiteGeometry.rectangle(west, south, east, north);
      acceptArea({name: 'Rectangle ' + [west,south,east,north].map(v => v.toFixed(3)).join(', '), geometry, source: {kind: origin === 'drawn' ? 'drawn-rectangle' : 'entered-rectangle', coordinates: {west,south,east,north}, coordinateSystem: 'WGS84 / EPSG:4326', createdAt: new Date().toISOString()}});
    } catch (error) {geometryError(userError(error));}
  }
  async function uploadArea() {
    const file = uploadInput.files[0]; if (!file) return;
    uploadError.hidden=true;uploadError.textContent='';
    const token=beginBoundaryLoad(file.name);
    try {
      if(/\.(?:shp|shx|dbf|prj|zip|kmz)$/i.test(file.name))throw Error('Open the layer in GIS, choose its polygon features, and export WGS84 longitude/latitude GeoJSON. For a shapefile, keep its .shp, .shx, .dbf and .prj together.');
      if (file.size > 8 * 1024 * 1024) throw new Error('Upload exceeds 8 MB. Use a smaller explicitly prepared GeoJSON; the tool will not silently simplify it.');
      const bytes = await file.arrayBuffer();
      const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes),kml=/\.kml$/i.test(file.name);
      const input = kml?SiteAreas.kmlPolygons(text):JSON.parse(text);
      if (token !== areaGeneration) return;
      const {shape:geometry,notes:normalizationNotes,operation}=SiteAreas.uploadedShape(input);
      if(kml)normalizationNotes.unshift('KML 2.2 polygon coordinates and interior rings imported in WGS84.');
      const sha256 = async value => {if (!window.crypto?.subtle) return null; try {const hash = await window.crypto.subtle.digest('SHA-256', value); return [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('');} catch (_) {return null;}};
      const [rawSha256, geometrySha256] = await Promise.all([sha256(bytes), sha256(new TextEncoder().encode(JSON.stringify(geometry)))]);
      if (token !== areaGeneration) return;
      const feature=input.type==='FeatureCollection'&&input.features.length===1?input.features[0]:input;
      const name=[feature.properties?.name,feature.properties?.NAME,input.name].find(s=>typeof s==='string'&&s.trim());
      acceptArea({name: name?.trim() || file.name, geometry, source: {kind: 'user-upload', name: file.name, bytes: file.size, loadedAt: new Date().toISOString(), coordinateSystem: 'WGS84 / EPSG:4326', ...(operation?{operation}:{}),rawSha256, geometrySha256, processing:normalizationNotes.join(' ')||'Longitude and latitude coordinates unchanged.', hashStatus: rawSha256 && geometrySha256 ? 'SHA-256 recorded' : 'Web Crypto hashing unavailable'}},token);
    } catch (error) {if (token === areaGeneration){
      uploadInput.value='';
      const message='Boundary file could not be accepted: '+userError(error)+(draftArea?' The selected footprint is still '+draftArea.name+'.':'');
      clearDraftErrors();uploadError.textContent=message;uploadError.hidden=false;
    }}finally{finishBoundaryLoad(token);}
  }
  function cancelAreaLookup() {
    areaGeneration++; areaController?.abort(); areaController=null; activeHucSearch=null;
    if(pendingBoundary || boundaryCheckError){pendingBoundary=null;boundaryCheckError='';updateCheckGuidance();}
  }
  function beginBoundaryLoad(name,key) {
    cancelAreaLookup();
    pendingBoundary={name,key,requested:false};
    updateCheckGuidance();
    return areaGeneration;
  }
  function finishBoundaryLoad(token) {
    if(token!==areaGeneration || !pendingBoundary)return;
    if(pendingBoundary.requested)boundaryCheckError='Check did not run. '+pendingBoundary.name+' could not be loaded.'+(draftArea?' The selected area is still '+draftArea.name+'.':'');
    pendingBoundary=null;areaController=null;updateCheckGuidance();
  }
  async function recentBoundaryResult(cache,key,limit,signal,load) {
    // Short-lived picker results retain the original provider receipt. An aborted request must never populate the cache.
    const hit=cache.get(key);
    if(hit && Date.now()-hit.time<10*60*1000)return hit.value;
    const value=await load();
    if(!signal.aborted){
      cache.delete(key);
      cache.set(key,{value,time:Date.now()});
      if(cache.size>limit)cache.delete(cache.keys().next().value);
    }
    return value;
  }
  function isExactHuc(term) {return /^\d+$/.test(term) && term.length === Number(hucLevel.value.slice(3));}
  function showHucMatches(result, point, page, scope) {
    const {items, complete} = result, pageNumber = page ?? 0;
    const focusResult = page !== undefined && areaMatches.contains(document.activeElement);
    const list = node('ul', {class:'sc-huc-results','aria-label':'Hydrologic unit results'});
    for (const item of items) {
      const states = item.states.split(',').map(s => s.trim()).filter(Boolean);
      for (const state of item.hierarchyStates || []) states.push(state+' (WBD hierarchy)');
      const label = [node('strong',{},item.unitName), node('span',{},item.kind.toUpperCase()+' '+item.id+(states.length?' · '+states.join(', '):''))];
      list.append(node('li',{},button(label,() => loadNamedArea(item),'sc-huc-result',{'data-huc':item.id})));
    }
    areaMatches.replaceChildren();
    if (items.length) {
      areaMatches.append(list);
      markCurrentHuc();
      const count = complete && !pageNumber ? ' · '+items.length+(items.length===1?' match':' matches') : '';
      areaStatus.textContent = scope + count + '. Choose a unit to load its boundary.';
    } else {
      const hint = point ? '' : areaText.value.trim() ? ' Clear the field to browse or try a location.' : ' Try a different state or a location.';
      areaStatus.textContent = scope + (complete && !pageNumber ? '. USGS returned no matches.' : '. No matches on this page.') + hint;
    }
    if (pageNumber || !complete) {
      const previous = button('Previous',() => searchAreas(point,pageNumber-1),'btn small',{'aria-label':'Previous page of hydrologic units'});
      const next = button('Next',() => searchAreas(point,pageNumber+1),'btn small',{'aria-label':'Next page of hydrologic units'});
      previous.disabled = !pageNumber; next.disabled = complete;
      areaMatches.append(node('div',{class:'sc-huc-pager'},previous,node('span',{},'Page '+(pageNumber+1)),next));
    }
    if (focusResult) areaMatches.querySelector('button:enabled')?.focus();
  }
  function markCurrentHuc() {
    for (const row of areaMatches.querySelectorAll('[data-huc]')) {
      if (row.dataset.huc === draftArea?.source?.id && (draftArea.source.hucKind || draftArea.source.kind) === hucLevel.value) row.setAttribute('aria-current','true');
      else row.removeAttribute('aria-current');
    }
  }
  async function searchAreas(point, page) {
    if(globalMode())return searchGlobalAreas(point,page);
    const huc = areaMethod.value === 'huc', text = areaText.value.trim();
    const input={kind:huc?hucLevel.value:areaKind.value,text,state:areaState.value||undefined,point,page:page??0};
    const exactHuc=huc && isExactHuc(text);
    const key=huc?JSON.stringify([input.kind,point?[point.lon,point.lat]:text.toUpperCase(),(point||exactHuc)?null:input.state,input.page]):null;
    if(huc && activeHucSearch===key)return;
    if(huc){if(point)lastLookupPoint=point;else clearLookupCoordinates();}
    if (page === undefined) resetAreaSearch();
    else {cancelAreaLookup(); hucDetailTarget = null;}
    if (!huc && !text) {areaStatus.textContent = 'Enter a boundary name.'; return;}
    const location = point ? ' at '+point.lat+'°, '+point.lon+'°' : '';
    const stateScope = exactHuc ? 'exact code' : areaState.selectedOptions[0].textContent;
    const scope = hucLevel.value.toUpperCase() + (point ? location : ' · '+stateScope);
    if (point) mapApi?.showHucPoint(point);
    areaController = new AbortController(); const token = areaGeneration, signal=areaController.signal;
    activeHucSearch=key;
    areaStatus.textContent = huc ? 'Looking up '+scope+' at USGS…' : 'Finding named boundaries…';
    try {
      const search=()=>window.SiteAreas.search(input,{signal});
      const result=huc?await recentBoundaryResult(recentHucPages,key,24,signal,search):await search();
      if (token !== areaGeneration) return;
      areaLookup = result;
      if (huc) {showHucMatches(result, point, page, scope); return;}
      areaStatus.textContent = result.items.length + (result.items.length === 1 ? ' match' : ' matches') + (result.complete === false ? ' · partial search; refine the name or inspect scope.' : '.') + (result.items.length ? ' Select one to load its polygon.' : '');
      if (result.items.length) {
        const matches = node('select', {id: 'sc-area-match', class: 'sc-select', 'aria-label': 'Boundary search results'}, node('option', {value: ''}, 'Select the exact boundary…'));
        result.items.forEach((item, i) => matches.append(node('option', {value: i}, item.name)));
        matches.addEventListener('change', () => {
          if (matches.value !== '') loadNamedArea(result.items[Number(matches.value)]);
          else {cancelAreaLookup(); hucDetailTarget = null; areaStatus.textContent='Select a result to load its polygon.';}
        });
        areaMatches.replaceChildren(matches);
      } else if (!result.complete) {
        areaStatus.textContent = 'No matches confirmed. The boundary search was incomplete. Review the search scope or retry Find boundaries.';
      }
      if (result.notes?.length && (result.items.length || !result.complete)) areaMatches.append(node('details', {class: 'sc-disclosure'}, node('summary', {}, 'Boundary search scope'), node('ul', {}, result.notes.map(note => node('li', {}, note)))));
    } catch (error) {if (token === areaGeneration) {
      const retry = huc && !point && !exactHuc && /timed out|HTTP 5\d\d/i.test(error.message)
        ? ' Try the complete HUC code or choose a location on the map.' : '';
      areaStatus.textContent = error.name === 'AbortError' ? 'Boundary search cancelled.' : userError(error) + retry;
    }}
    finally {if (token === areaGeneration){areaController=null;activeHucSearch=null;}}
  }
  async function searchGlobalAreas(point,page=0) {
    resetAreaSearch();areaController=new AbortController();const token=areaGeneration;
    const layer=areaMethod.value==='mrb'?'mrb':basinLevel.value;
    if(basinCountry.dataset.layer && basinCountry.dataset.layer!==layer)showCountryCoverage('',{});
    if(point){lastLookupPoint=point;basinCountry.value='';areaText.value='';mapApi?.showHucPoint(point);}
    else clearLookupCoordinates();
    areaStatus.textContent='Finding basin boundaries…';
    try {
      const result=await SiteGlobalBasins.search({layer,text:areaText.value,country:basinCountry.value,point,page,signal:areaController.signal});
      if(token!==areaGeneration)return;
      if(basinCountry.dataset.layer!==layer)showCountryCoverage(layer,result.countryCounts);
      const scope=point?'Searched all countries at '+point.lat+', '+point.lon+'. ':'';
      let message;
      if(result.total)message=result.total.toLocaleString()+' matching '+(result.total===1?'basin.':'basins.')+' Choose a boundary to load it.';
      else if(point)message='No packaged basin at this location in this layer. For U.S. locations including Hawaii, try U.S. hydrologic units. You can also enter a rectangle or upload a boundary.';
      else if(basinCountry.value && !result.countryCounts[basinCountry.value])message='No basins indexed under '+basinCountries.get(basinCountry.value)+' in this layer. Try a location lookup, another layer or an uploaded boundary.';
      else message='No matching basin in this selection. Change the country, name or code.';
      areaStatus.textContent=scope+message;
      if(!result.items.length)return;
      const list=node('ul',{class:'sc-huc-results','aria-label':'Global basin results'});
      for(const item of result.items){
        const names=item.countries.map(id=>basinCountries.get(id)||id);
        const details=(layer==='mrb'?'GRDC ':'HydroBASINS ')+item.id+(layer==='mrb'?' · '+item.areaKm2.toLocaleString(undefined,{maximumFractionDigits:1})+' km²':'')+(names.length?' · '+names.join(', '):'');
        const row=[node('strong',{},item.name),node('span',{},details)];
        if(item.matchNote)row.push(node('span',{},item.matchNote));
        list.append(node('li',{},button(row,()=>loadGlobalArea(item),'sc-huc-result',{'data-basin':item.id})));
      }
      areaMatches.append(list);
      if(result.total>12){
        const prev=button('Previous',()=>searchGlobalAreas(point,page-1),'btn small',{'aria-label':'Previous page of global basins'});
        const next=button('Next',()=>searchGlobalAreas(point,page+1),'btn small',{'aria-label':'Next page of global basins'});
        prev.disabled=page===0;next.disabled=(page+1)*12>=result.total;
        areaMatches.append(node('div',{class:'sc-huc-pager'},prev,node('span',{},'Page '+(page+1)+' of '+Math.ceil(result.total/12)),next));
        if(page>0)list.querySelector('button')?.focus();
      }
    } catch(error){if(token===areaGeneration)areaStatus.textContent='Boundary search incomplete. '+userError(error);}
  }
  function showCountryCoverage(layer,counts) {
    basinCountry.dataset.layer=layer;
    for(const option of basinCountry.options){
      if(option.value)option.textContent=basinCountries.get(option.value)+(layer && !counts[option.value]?' · no indexed basins':'');
    }
  }
  async function loadGlobalArea(item) {
    const key=item.layer+'/'+item.id;
    if(pendingBoundary?.key===key)return;
    const token=beginBoundaryLoad(item.name||'basin '+item.id,key);areaController=new AbortController();
    areaStatus.textContent='Loading and verifying the basin boundary…';
    try{
      const area=await SiteGlobalBasins.load(item.layer,item.id,{signal:areaController.signal});
      if(token!==areaGeneration)return;
      acceptArea(area,token);areaStatus.textContent='Boundary accepted. Check site to apply it.';
      for(const row of areaMatches.querySelectorAll('[data-basin]')) {
        if(row.dataset.basin===item.id)row.setAttribute('aria-current','true');else row.removeAttribute('aria-current');
      }
    }catch(error){if(token===areaGeneration)areaStatus.textContent='Boundary not loaded. '+userError(error);}
    finally{finishBoundaryLoad(token);}
  }
  async function loadNamedArea(item) {
    const detail=item.kind===hucLevel.value?hucDetail.value:undefined;
    const key=[item.kind,item.id,item.layer,detail].join('/');
    if(pendingBoundary?.key===key)return;
    const token=beginBoundaryLoad(item.name||item.kind.toUpperCase()+' '+item.id,key);
    areaController=new AbortController();const {signal}=areaController;
    hucDetailTarget = item.kind === hucLevel.value ? item : null;
    areaStatus.textContent = 'Loading and validating the selected boundary…';
    try {
      const area=await recentBoundaryResult(recentNamedAreas,key,2,signal,()=>window.SiteAreas.load(item,{signal,wbdDetail:detail}));
      if (token !== areaGeneration) return;
      const prior = draftArea?.source;
      const searchRequests = areaLookup?.requests || (prior?.kind === item.kind && prior.id === item.id ? prior.searchRequests : null) || [];
      acceptArea({...area, source: {...area.source, searchRequests}},token); markCurrentHuc(); areaStatus.textContent = 'Boundary accepted. Check site to apply it.';
    } catch (error) {if (token === areaGeneration) {
      let retry = '';
      if (hucDetailTarget && hucDetail.value === 'full' && /limit|vertices|validation budget|too complex|timed out|self-intersection|repeats a vertex|touching/i.test(error.message)) retry = ' Select USGS screening geometry to request a generalized boundary.';
      if (hucDetailTarget && hucDetail.value === 'screening' && /self-intersection|repeats a vertex|touching/i.test(error.message)) retry = ' Try Full USGS geometry for this unit.';
      const prior = draftArea?.source;
      let retained = draftArea ? ' The selected boundary is still '+draftArea.name : '';
      if (hucDetailTarget && (prior?.hucKind || prior?.kind) === item.kind && prior.id === item.id && Number.isFinite(prior.maxAllowableOffsetDegrees)) {
        const detail = prior.maxAllowableOffsetDegrees === 0 ? 'full' : 'screening';
        if (detail !== hucDetail.value) retry = '';
        hucDetail.value = detail;
        retained += detail === 'full' ? ' (full USGS geometry)' : ' (USGS screening geometry)';
      }
      areaStatus.textContent = error.name === 'AbortError' ? 'Boundary loading cancelled.' : 'Boundary not loaded. '+userError(error)+retry+(retained ? retained+'.' : '');
      if (error.sourceGeometryUrl) areaStatus.append(' ',link(error.sourceGeometryUrl,'Open Census source GeoJSON'));
    }}
    finally {finishBoundaryLoad(token);}
  }

  function cancelPending() {
    if (loadingKind === 'coops-preflight' && discovery?.coopsPreflight) discovery.coopsPreflight = {...discovery.coopsPreflight, running: false, cancelled: true, complete: false};
    generation++;
    if (controller) controller.abort();
    controller = null; loading = ''; loadingKind = '';
  }
  function clearProviderState() {
    stationChoiceRequired = false;
    stationNetwork = 'all';stationSort='relevance';
    cancelPending(); discovery = null; sample = null; stationDownloadPlan = null; savedLabel = ''; selectedStationId = ''; activeSeries = 0; networkError = ''; stationSearch = ''; stationRelation = 'all'; stationPage = 0; coopsFilter = 'matching';
    clearAccessState();
    mapApi?.setStations([], '');
  }
  // This handler executes inside the worker with the same bundled geometry, screening code and catalog.
  function handleAreaScreening({data:message}) {
    if(message.catalog){self.InventoryApp={data:JSON.parse(message.catalog)};return;}
    if(message.geometry)self.projectGeometry=self.SiteGeometry.normalize(message.geometry);
    const shape=self.projectGeometry,query={...message.query,geometry:shape},source=message.provenance;
    // Geometry identity cannot cross a worker boundary. Carry only the provenance independently verified by the page.
    self.SiteAreas={
      isWbd:g=>g===shape&&source.wbd,
      censusJurisdiction:(g,id)=>g===shape&&id===query.areaSource?.id?source.jurisdiction:null
    };
    self.SiteGlobalBasins={verifiedReference:g=>g===shape&&source.verifiedBasin,countriesFor:g=>g===shape?source.countries:null};
    const data=self.InventoryApp.data;
    self.postMessage(self.SiteScreening.evaluateAll(data.products,data.screening.rules,query,message.today));
  }
  function stopScreeningWorker() {
    screeningWorker?.terminate();screeningWorker=null;workerGeometry=null;
  }
  function areaWorkerRows(next,signal,today) {
    return new Promise((resolve,reject)=>{
      const finish=(value,error)=>{
        signal.removeEventListener('abort',abort);
        if(screeningWorker){screeningWorker.onmessage=null;screeningWorker.onerror=null;}
        if(error||!value)stopScreeningWorker();
        if(error)reject(error);else resolve(value);
      };
      const abort=()=>finish(null);
      try{
        if(!screeningWorker){
          const parts=['turf-code','jsts-code','geometry-code','screening-code'].flatMap(id=>[document.getElementById(id).textContent,'\n;\n']);
          parts.push('self.onmessage=',handleAreaScreening.toString(),';');
          const url=URL.createObjectURL(new Blob(parts,{type:'text/javascript'}));
          try{screeningWorker=new Worker(url,{name:'inventory-area-screening'});}finally{URL.revokeObjectURL(url);}
          screeningWorker.postMessage({catalog:document.getElementById('inventory-data').textContent});
        }
        const {geometry,...query}=next,shape=SiteGeometry.normalize(geometry);
        const provenance={wbd:!!SiteAreas.isWbd(shape),jurisdiction:SiteAreas.censusJurisdiction(shape,next.areaSource?.id),
          verifiedBasin:!!SiteGlobalBasins.verifiedReference(shape),countries:SiteGlobalBasins.countriesFor(shape)};
        screeningWorker.onmessage=event=>finish(event.data);
        screeningWorker.onerror=event=>{event.preventDefault();finish(null,new Error(event.message));};
        signal.addEventListener('abort',abort,{once:true});
        screeningWorker.postMessage({query,geometry:workerGeometry===shape?null:shape,provenance,today});
        workerGeometry=shape;
      }catch(error){finish(null,error);}
    });
  }
  async function screenArea(next,importGeneration=null) {
    screeningController?.abort();
    const controller=new AbortController();
    // A submitted footprint covers every hazard. Changing the displayed hazard can supersede an import, but the submitted calculation still applies.
    const current=()=>!controller.signal.aborted&&(importGeneration===null||importGeneration===projectImportGeneration);
    screeningController=controller;
    runSite.setAttribute('aria-busy','true');updateCheckGuidance();announce.textContent='Screening the selected footprint.';
    try{
      await new Promise(resolve=>{const fallback=setTimeout(resolve,100);requestAnimationFrame(()=>setTimeout(()=>{clearTimeout(fallback);resolve();},0));});
      if(!current())return null;
      if(results.length&&sameScreeningQuery(next))return results;
      const today=new Date().toISOString().slice(0,10);
      let rows;
      try{rows=await areaWorkerRows(next,controller.signal,today);}
      catch{if(current())rows=SiteScreening.evaluateAll(products,rules,next,today);}
      return current()?rows:null;
    }finally{
      if(screeningController===controller){screeningController=null;runSite.removeAttribute('aria-busy');updateCheckGuidance();}
    }
  }
  function sameScreeningQuery(next) {
    return ['mode','lat','lon','radiusKm','bufferKm','start','end','areaName'].every(key=>(next[key]??null)===(query[key]??null))&&
      (next.geometry===query.geometry||JSON.stringify(next.geometry||null)===JSON.stringify(query.geometry||null))&&
      (next.areaSource===query.areaSource||JSON.stringify(next.areaSource||null)===JSON.stringify(query.areaSource||null));
  }
  function setQuery(next, source = 'load', prepared=null) {
    screeningController?.abort();
    const submitted = source === 'submit';
    pointChosen = next.mode !== 'area' && source !== 'initial';
    projectImportGeneration++;invalidateShare();
    const boundary = next.areaSource;
    if (!submitted) {
      checkedCustomSite = source === 'project';
      clearAreaSearch();
      const hucKind = boundary?.hucKind || boundary?.kind;
      if (next.mode === 'area' && boundary?.kind === 'global-basin') {
        areaMethod.value=boundary.layer==='mrb'?'mrb':'atlas';previousMethod=areaMethod.value;
        if(boundary.layer!=='mrb')basinLevel.value=boundary.layer;
        areaText.value=boundary.id;basinCountry.value='';
        showAreaMethod();
      } else if (next.mode === 'area' && /^huc(2|4|6|8|10|12)$/.test(hucKind)) {
        areaMethod.value = 'huc'; previousMethod='huc'; hucLevel.value = hucKind;
        hucDetail.value = boundary.maxAllowableOffsetDegrees === 0 ? 'full' : 'screening';
        areaText.value = boundary.id;
        hucDetailTarget = {kind:hucKind,id:boundary.id};
        updateHucDetailLabel(); showAreaMethod();
      }
    }
    const applyCurrent = submitted || (!dirty && draftMode===next.mode);
    if (applyCurrent && results.length && sameScreeningQuery(next)) {dirty=false;updateCheckGuidance();clearDraftErrors();renderHazardChoice();renderOverview();renderPanel();updateDraftMap();return;}
    cancelAvailability();projectEvidence.clear();projectFileSearches.clear();
    // Rechecking unchanged inputs above preserves the distinction between a case and a user's site.
    if (submitted) {explicitSelection = false; checkedCustomSite = true;}
    clearProviderState(); query = next.mode === 'area' ? {...next, geometry: window.SiteGeometry.normalize(next.geometry), mode: 'area', bufferKm: next.bufferKm ?? 0} : {...next, mode: 'point', radiusKm: next.radiusKm ?? 100};
    dirty = false; updateCheckGuidance(); clearDraftErrors();
    draftMode = query.mode;if(draftMode==='area'&&!(restoringProject&&keptResults.length))showProjectMap();
    if (query.mode === 'area') {draftArea = {name: query.areaName, geometry: query.geometry, source: query.areaSource}; draftBufferKm = query.bufferKm;}
    else draftPoint = {...query};
    renderGeometryControls();
    summaryExport.disabled = false;
    document.getElementById('sc-start').value = query.start; document.getElementById('sc-end').value = query.end;
    if (!submitted) resetPeriod();
    results = prepared||window.SiteScreening.evaluateAll(products, rules, query);
    selectScopedRecord();
    renderSummary(); renderList(); renderOverview(); renderPanel(); updateDraftMap(true); updateSharedProject();saveRecent();
  }
  function selectProduct(id) {
    projectImportGeneration++;invalidateShare();
    if (!byId.has(id)) return;
    if (id !== selectedId) clearProviderState();
    selectedId = id;explicitSelection=true; renderSummary(); renderList(); renderPanel();renderOverview();updateSharedProject();saveRecent();
    if (window.matchMedia('(max-width: 850px)').matches) reveal(panel);
    else list.querySelector('[aria-pressed="true"]')?.focus({preventScroll: true});
  }
  function renderSummary() {
    renderHazardChoice();
    const scoped = scopedResults();
    const entries = [
      ['possible', scoped.filter(r=>r.status==='possible').length, 'Potential matches', 'Check partial coverage and limits'],
      ['lookup', scoped.filter(r=>lookupStatus(r.status)).length, 'Needs a next step', 'Filter by the action below'],
      ['excluded', scoped.filter(r=>r.status==='excluded').length, 'Outside area or dates', 'Each result names the failed check']
    ];
    const filters=entries.map(([value,count,title,subtitle])=>{
      const control=button('',()=>{statusFilter=value;actionFilter='';renderSummary();renderList();summary.querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});},'',{'aria-pressed':String(statusFilter===value)});
      control.append(node('b',{},count),node('span',{},node('strong',{},title),subtitle));return control;
    });
    summary.replaceChildren(node('div',{class:'sc-summary-caption'},p(screeningScope(scoped)+' · '+siteLabel(query)+' · '+dateRange(query)),button('Show all results in this group',()=>{compareAllDatasets=true;clearFilters();renderOverview();},'btn small',{'aria-pressed':String(statusFilter==='all'&&(!scoped.length||compareAllDatasets||scoped.length<=shortlistLimit))})),
      node('div',{class:'sc-summary-outcomes',role:'group','aria-label':'Dataset screening outcomes'},...filters));
    if (statusFilter==='lookup') {
      const counts=new Map();for(const result of scoped.filter(r=>lookupStatus(r.status)))counts.set(result.label,(counts.get(result.label)||0)+1);
      summary.append(node('div',{class:'sc-action-filters',role:'group','aria-label':'Filter next steps'},...[...counts].map(([label,count])=>button(label+' ('+count+')',()=>{actionFilter=actionFilter===label?'':label;renderSummary();renderList();},'btn small',{'aria-pressed':String(actionFilter===label)}))));
    }
  }
  function renderList() {
    const scoped = scopedResults();
    const filtered = scoped.filter(r => {
      const product = byId.get(r.productId);
      return (statusFilter === 'all' || (statusFilter === 'lookup' ? lookupStatus(r.status) : r.status === statusFilter)) && (!actionFilter || r.label===actionFilter) &&
        (!liveOnly || supported.has(r.productId)) &&
        (!accessFilterValue || accessProfile(r.productId).kind === accessFilterValue) &&
        (!searchTerm || [product.product_name, product.provider, product.variable].join(' ').toLowerCase().includes(searchTerm));
    }).sort((a,b) => Number(supported.has(b.productId)) - Number(supported.has(a.productId)) || byId.get(a.productId).product_name.localeCompare(byId.get(b.productId).product_name));
    caption.textContent = filtered.length+' of '+scoped.length+' sources';
    const previousScroll = list.scrollTop;
    list.replaceChildren();
    if (hazardFilter === null) return;
    if (!filtered.length) {
      list.append(node('div', {class: 'sc-empty'}, node('strong', {}, 'No records match these filters'), 'Clear the filters to see this hazard group, or choose another group above.', button('Clear filters', clearFilters, 'btn small')));
      return;
    }
    const selected=hasSelectedDataset();
    for (const r of filtered) {
      const product = byId.get(r.productId);
      const b = button('', () => selectProduct(r.productId), 'sc-record', {'aria-pressed':String(selected&&selectedId===r.productId),'data-product':r.productId});
      b.append(node('h3', {}, product.product_name), node('span', {class:'sc-provider-label'}, product.provider));
      list.append(b);
    }
    list.scrollTop = previousScroll;
  }
  function clearFilters() {
    statusFilter = 'all'; actionFilter = ''; searchTerm = ''; liveOnly = false; accessFilterValue = '';
    search.value = ''; liveFilter.checked = false; accessFilter.value = '';
    renderSummary(); renderList();
  }
  function evidenceLinks(product, rule) {
    const ids = rule && Array.isArray(rule.evidence_ids) ? rule.evidence_ids : product.evidence_ids;
    return node('div', {class: 'sc-source-links'}, ids.slice(0, 5).map((id, i) => {
      const source = data.sources[id];
      if (!source) return null;
      const a = link(source.url, 'Source ' + (i + 1) + ' ↗');
      a.title = source.title; a.setAttribute('aria-label', source.title);
      return a;
    }));
  }
  function stationWorkflowStatus(counts=previewCounts()) {
    if (!supported.has(selectedId) || !sample) return null;
    const stale = dirty ? ' For the last submitted project; inputs have changed.' : '';
    const count = counts.count;
    const datum = selectedId === 'noaa_coops_water_level' ? ' · datum ' + (sample.provenance?.datumCode || sample.provenance?.datum || 'not established') : '';
    const days = !counts.variable && Number.isInteger(sample.provenance?.reportingDays) ? ' on ' + sample.provenance.reportingDays + ' of ' + sample.provenance.windowDays + (sample.provenance.windowDays === 1 ? ' day' : ' days') : '';
    return {tone: savedLabel || !counts.quantified ? 'warning' : 'success', title: previewEvidenceLabel(counts) + ' · ' + count + (selectedId==='ghcn_daily'?' numeric daily values':' numeric values')+(count>counts.quantified?' · '+counts.quantified+' quantified':''),
      detail: sample.station.name + ' [' + sample.station.id + '] · ' + previewPeriod(sample.window) + datum + (days ? ' · reports' + days : '') + '. ' + (savedLabel ? 'Saved provider response; no live request.' : '') + stale};
  }
  function renderCoverageTimeline(rule) {
    if (!window.SiteCoverageTimeline) return null;
    const station = discovery?.stations.find(item => item.id === selectedStationId);
    const model = SiteCoverageTimeline.model(query, rule, station,{fullRecord:timelineFull,index:rule?.time?.index_reference?SiteScreening.deriveIndexSnapshot(data.gridAccess,rule.time.index_reference):null});
    if (model.state !== 'ready') return p('Metadata timeline: ' + (model.rows.find(row => row.id !== 'project')?.note || model.notes.find(note => !note.startsWith('This is a metadata') && !note.startsWith('The axis focuses')) || 'Dated product or station metadata are not established.'), 'sc-timeline-unknown');
    const section = node('section', {class: 'sc-timeline', 'aria-label': 'Project and metadata period timeline'}, node('h3', {}, model.title),
      p(station ? 'Station bars show listed record spans. Individual days can have gaps.' : 'Dataset-wide record spans can contain gaps. See the matrix for regional coverage.', 'sc-timeline-note'),button(timelineFull?'Zoom to project':'Show full record',()=>{timelineFull=!timelineFull;renderPanel();},'btn small'));
    const rows = node('div', {class: 'sc-timeline-rows'});
    for (const row of model.rows.filter(row => row.segments.length)) {
      const track = node('div', {role: 'group', class: 'sc-timeline-track', 'aria-label': row.label + '; ' + row.note});
      const a=(model.project.startMs-model.axis.startMs)/(model.axis.endMs-model.axis.startMs),b=(model.project.endMs-model.axis.startMs)/(model.axis.endMs-model.axis.startMs);
      track.append(node('span',{class:'sc-project-window',style:'left:'+(a*100)+'%;width:'+((b-a)*100)+'%',title:'Project '+dateRange(query),'aria-hidden':'true'}));
      for (const tick of model.axis.ticks || []) track.append(node('span', {class:'sc-timeline-gridline',style:'left:'+(tick.fraction*100)+'%','aria-hidden':'true'}));
      for (const segment of row.segments) {
        if (!Number.isFinite(segment.startFraction) || !Number.isFinite(segment.endFraction)) continue;
        const classes = ['sc-timeline-segment', segment.kind, segment.openStart || segment.openEnd ? 'open' : '', segment.clippedStart ? 'clipped-start' : '', segment.clippedEnd ? 'clipped-end' : '', segment.point ? 'point' : ''].filter(Boolean).join(' ');
        const label = String(segment.label).replace(/\.000Z/g, 'Z');
        track.append(node('span', {class: classes, style: 'left:' + (segment.startFraction * 100) + '%;width:' + ((segment.endFraction - segment.startFraction) * 100) + '%', title: label, role: 'img', 'aria-label': label}));
      }
      const offscreen = row.segments.filter(segment => segment.offscreen).length;
      const unresolved = row.segments.filter(segment => segment.unknown || segment.invalid).length;
      const label = node('div', {class: 'sc-timeline-row-label', title: row.note}, row.label,
        !row.segments.length ? node('small', {}, 'Dates not established') : offscreen || unresolved ? node('small', {}, [offscreen ? offscreen + ' offscreen interval(s)' : '', unresolved ? unresolved + ' unresolved interval(s)' : ''].filter(Boolean).join(' · ')) : null);
      rows.append(node('div', {class: 'sc-timeline-row'}, label, track));
    }
    const axis = node('div', {class: 'sc-timeline-axis'}, (model.axis.ticks || []).map(tick => node('span', {style:'left:'+(tick.fraction*100)+'%'}, tick.label)));
    section.append(node('div', {class: 'sc-timeline-axis-row'}, node('span', {}, 'Visible dates'), axis));
    const visibleMarkers = model.markers.filter(marker => Number.isFinite(marker.positionFraction));
    if (visibleMarkers.length) section.append(node('div', {class: 'sc-timeline-row sc-timeline-marker-row'}, node('span', {class: 'sc-timeline-row-label'}, 'Metadata boundaries'),
      node('div', {class: 'sc-timeline-marker-track'}, visibleMarkers.map(marker => node('span', {class: 'sc-timeline-marker', style: 'left:' + (marker.positionFraction * 100) + '%', title: marker.label, role: 'img', 'aria-label': marker.label})))));
    const shown=model.rows.flatMap(row=>row.segments).filter(s=>Number.isFinite(s.startFraction)&&Number.isFinite(s.endFraction));
    section.append(rows,node('p',{class:'sc-timeline-legend'},node('span',{class:'project-window'},'Project window'),
      shown.some(s=>s.kind==='nominal') ? node('span',{class:'nominal'},'Catalog metadata') : null,
      shown.some(s=>s.kind==='station') ? node('span',{class:'station'},'Station metadata') : null,
      shown.some(s=>s.kind==='uncertain'||s.openStart||s.openEnd) ? node('span',{class:'uncertain'},'Open / uncertain') : null));
    section.append(node('details', {class: 'sc-disclosure','data-reading':'intervals'}, node('summary', {}, 'Exact intervals and timeline qualifications'),
      model.markers.length ? node('ul', {class: 'sc-timeline-markers'}, model.markers.map(marker => node('li', {}, marker.label + (marker.offscreen ? ' (' + marker.offscreen + ' the visible dates)' : '')))) : null,
      ...model.rows.map(row => node('div', {class: 'sc-timeline-row-details'}, node('strong', {}, row.label), p(row.note),
        row.segments.length ? node('ul', {}, row.segments.map(segment => node('li', {}, String(segment.label || 'Period unresolved').replace(/\.000Z/g, 'Z') +
          (segment.openStart || segment.openEnd ? ' Open endpoint: support beyond a known boundary is unconfirmed.' : '') +
          (segment.clippedStart || segment.clippedEnd ? ' Extends beyond the visible axis.' : '') + (segment.offscreen ? ' Entire interval is ' + segment.offscreen + ' the visible axis.' : '')))) : p('No dated interval is established.'))),
      node('ul', {}, model.notes.slice(1).map(note => node('li', {}, note)))));
    return section;
  }
  // Show the gaps in the requested window separately from the full archive timeline.
  function projectPeriods(result) {
    const segments=result.temporalSegments||[];
    if(segments.length<4 || result.spatialRelation==='outside')return null;
    const monthly=result.temporalResolution==='monthly_solution';
    const format=stamp=>monthly?stamp.slice(0,7):stamp;
    const groups=new Map();
    for(const segment of segments){
      const title=segment.kind==='documented'?(monthly?'Months with solutions':'Documented dates')
        :segment.kind==='outside'?(monthly?'Months without a documented solution':'Outside documented dates or in a gap'):'Dates to check';
      if(!groups.has(title))groups.set(title,[]);
      const from=format(segment.start),to=format(segment.end);
      groups.get(title).push(node('li',{},from===to?from:from+' to '+to));
    }
    return node('details',{class:'sc-disclosure sc-project-periods','data-reading':'project-periods'},
      node('summary',{},'Inspect dates and gaps'),
      [...groups].map(([title,items])=>node('div',{},node('strong',{},title),node('ul',{},items))),
      p(monthly?'Each month refers to a storage solution. Sampling dates vary.':'Catalog dates alone cannot establish local observations or valid cells.'));
  }
  let panelProject=null, panelContext='', panelSample=null;
  const variableNotes=new Map();
  function renderPanel() {
    chartResizeObserver?.disconnect();
    chartResizeObserver = null;
    panel.removeAttribute('aria-labelledby');
    coopsDateNote.hidden = hazardFilter === null || selectedId !== 'noaa_coops_water_level';
    coopsDateNote.textContent = coopsDateNote.hidden ? '' : coopsDateGuidance;
    if (hazardFilter === null) {panel.replaceChildren();return;}
    const product = byId.get(selectedId), screening = resultFor(selectedId);
    if (!product || !screening) return;
    renderList();
    if(!hasSelectedDataset()){
      panel.replaceChildren(p('Choose a dataset to inspect its coverage and access route.'));
      return;
    }
    const rule = rules[selectedId] || {};
    const canPreview = supported.has(selectedId);
    panel.setAttribute('aria-labelledby','sc-detail-title');
    const head = node('div', {class: 'sc-detail-head'}, node('h2', {id:'sc-detail-title'}, product.product_name),
      p(product.provider + ' · ' + siteLabel(query), 'sc-detail-provider'),
      node('div', {class: 'sc-detail-actions'}, button('View full inventory record', () => app.openRecord(selectedId), 'btn small'),
        link(product.access_url, (rule.station_lookup_label || 'Provider access')+' ↗', 'btn small')));
    const body = node('div', {class: 'sc-body'});
    const fitNote=measurementFitNote();
    if(fitNote)body.append(p(fitNote,'sc-callout'));
    const measured=measurementFacts();
    if(measured.length)body.append(node('dl',{class:'sc-facts sc-measurement-facts'},measured.map(([key,value])=>fact(key,value))));
    if(measurementId==='annual-peak'&&selectedId==='usgs_streamflow'){
      const station=sample?.station.id||selectedStationId,route=station&&SiteProviders.usgsStationLinks(station,query).find(x=>x.label==='Annual peak discharge');
      const boxes=SiteGeometry.searchBoxes(query);
      body.append(node('div',{class:'sc-callout'},
        route?link(route.url,'Open the station’s annual instantaneous peaks ↗'):null,
        p('The separate USGS peak search covers all years. Check each results page and confirm the gauge is within your project. The search rectangle can extend beyond it.'),
        boxes.map((box,i)=>{
          const params=new URLSearchParams({f:'html',parameter_code:'00060',bbox:box.join(','),limit:100});
          return link('https://api.waterdata.usgs.gov/ogcapi/v1/collections/peaks/items?'+params,
            'Check USGS peak records in search rectangle'+(boxes.length>1?' '+(i+1):'')+' ↗');
        })));
    }
    const lead = !sample && !discovery ? screening.reasons[0] : null;
    const periods=!sample&&!discovery?projectPeriods(screening):null;
    const dateList=reason=>periods&&reason?.startsWith('Documented date overlap: ');
    const supportingReasons = screening.reasons.filter(reason => reason !== lead && !dateList(reason) && !(screening.notices || []).includes(reason));
    const reasonsList=supportingReasons.length?node('ul',{},supportingReasons.map(reason=>node('li',{},app.readingText(reason)))):null;
    const why = node('details', {class: 'sc-disclosure','data-reading':'coverage'}, node('summary', {}, sample || discovery ? 'Catalog screening and sources' : 'Why this result?'),
      node('dl', {class: 'sc-facts'}, fact('Spatial check', screening.spatial), fact('Temporal check', screening.temporal), fact('Site versus extent', ({within:'Inside',partial:'Partly inside',outside:'Outside',near:'Near approximate edge',unknown:'Not established'}[screening.spatialRelation] || 'Not established'))),
      supportingReasons.join(' ').length>500?node('details',{class:'sc-disclosure','data-reading':'qualifications'},node('summary',{},'Full coverage qualifications'),reasonsList):reasonsList,
      prose('Catalog period: ' + product.temporal_coverage, ''), prose('Catalog domain: ' + product.geographic_coverage, ''), evidenceLinks(product, rule));
    if (!sample && !discovery) {
      body.append(node('div', {class: 'sc-coverage'}, badge(statusGroup(screening).icon+' '+screeningFamily(screening), screening.status+' '+statusGroup(screening).key),
        screening.label !== screeningFamily(screening) ? p(screening.label, 'sc-coverage-specific') : null,
        lead && !dateList(lead) ? prose(lead) : null, periods?p(matrixDates(screening)):null, periods, why));
    }
    if (screening.notices?.length) {
      const notices=screening.notices.length===1 ? prose(screening.notices[0], 'sc-record-notice')
        : node('ul',{class:'sc-record-notice'},screening.notices.map(message=>node('li',{},app.readingText(message))));
      const summary=selectedId==='ims_snow_ice'?'Grid availability differs by date. Check before switching resolution.'
        :selectedId==='smap_l4_surface_rootzone_moisture'?'Some estimates use the model alone during SMAP outages. Check assimilation dates.':null;
      (sample || discovery ? why : body).append(summary&&screening.notices.length>1
        ?node('details',{class:'sc-disclosure sc-record-notice','data-reading':'notices'},node('summary',{},summary),notices):notices);
    }
    if (dirty) body.append(p('Results below describe the last submitted project. The map shows the draft geometry. Run Check site to apply edited inputs.', 'sc-callout'));
    if (canPreview) {
      if (sample) {
        renderSample(body, product);
        const selected = discovery?.stations.find(station => station.id === selectedStationId);
        if (selected) renderStationDownload(body, selected, previewWindow(selected));
      }
      renderProvider(body, product, screening);
      if (sample && selectedId === 'noaa_coops_water_level') {
        const controls = node('div', {class:'sc-preview-controls',role:'group','aria-label':'Water-level preview settings'});
        for (const control of body.querySelectorAll('.sc-coops-product, .sc-coops-datum')) controls.append(control);
        body.querySelector('.sc-sample-heading').after(controls);
      }
    }
    else {
      if(selectedId==='grdc_discharge') renderGrdcCatalogue(body, product);
      renderAccess(body, product, screening);
    }
    const timeline = renderCoverageTimeline(rule);
    if (window.SnowMap.supports(selectedId)) {
      const example = node('details',{class:'sc-disclosure'},node('summary',{},'Explore the Brundage snow map example'));
      example.addEventListener('toggle',()=>{if (example.open && !example.querySelector('figure')) example.append(window.SnowMap.render(data.snowExample,node));});
      body.append(example);
    }
    if (timeline) body.append(timeline);
    if (sample || discovery) body.append(why);
    const terms = node('div', {class: 'sc-terms'},
      selectedId==='ghcn_daily'?null:prose(product.limitations[0] || product.non_uses[0] || 'See the full record for scientific limitations.'),
      node('p', {}, node('strong', {}, 'Commercial use · '), human(product.commercial_use_status), ' ', link(product.license_url || product.documentation_url, 'Provider terms ↗')));
    if(selectedId==='ghcn_daily') why.append(prose(product.limitations[0]));
    body.append(terms,button('Back to dataset results ↑',()=>reveal(overview),'sc-text-action'));
    // Refreshes of the same result should not interrupt a note or collapse the context being read.
    const context=JSON.stringify([selectedId,hazardFilter,measurementId,selectedStationId,sample&&activeSeries,sample?.series?.[activeSeries]?.key,coopsProduct,accessOptions]);
    const samePreview=panelProject===query&&panelSample===sample;
    const sameResult=samePreview&&context===panelContext;
    if(!samePreview)variableNotes.clear();
    const previousNote=sample?variableNotes.get(context):sameResult&&panel.querySelector('#sc-keep-note');
    const editing=previousNote===document.activeElement;
    const keepNote=previousNote||node('input',{type:'text',maxlength:500,id:'sc-keep-note','aria-label':'Optional reason for keeping this result',placeholder:'Optional note'});
    if(sample)variableNotes.set(context,keepNote);
    const empty=discovery?.emptyPreview?.stationId&&discovery.emptyPreview.stationId===selectedStationId;
    const directory=!sample&&!empty&&!networkError&&(discovery||selectedId==='ghcn_daily'&&evidenceFor(selectedId)?.coverage?.emptyDirectory);
    const changed=directory&&selectedStationId&&discovery?.changedPreviewStationId===selectedStationId;
    const hasValues=hasPreviewValues(sample?.series?.[activeSeries]);
    const keepLabel=sample?(hasValues?'Keep observation preview':'Keep observation check'):
      changed?'Keep observation preview':directory?'Keep station directory only':empty?'Keep observation check':networkError?'Keep failed check':'Keep this result';
    const keep=()=>keepResult(null,keepNote);
    const actions=node('div',{class:'sc-project-actions'},keepNote,
      button(keepLabel,keep,sample&&hasValues?'btn primary small':'btn small',{id:'sc-keep-result',disabled:dirty||changed||loadingKind==='retrieval'?'':undefined}),
      changed?button('Keep station directory only',keep,'btn small',{id:'sc-keep-directory',disabled:dirty||loading?'':undefined}):null,
      button('Compare now',comparison.show,'btn small',{id:'sc-compare-now',hidden:keptResults.length<2?'':undefined,'aria-controls':'sc-comparison'}));
    const status=node('span',{id:'sc-keep-status',class:'sc-help',role:'status'});
    if(changed&&!loading){
      const station=discovery.stations.find(s=>s.id===selectedStationId),datum=coopsStatus(station).selectedDatum;
      const retrieve=body.querySelector('#sc-coops-retrieve');
      const selection=[station.id,SiteCoopsAvailability.productSpec(station).label,datum].filter(Boolean).join(' · ');
      head.append(node('div',{id:'sc-preview-needed',class:'sc-callout',role:'status',tabindex:'-1'},'No preview loaded for '+selection+'. ',
        retrieve?'Retrieve this selection to keep readings. ':'Check this station’s product, dates and datum before retrieving readings. ',
        'The directory contains station metadata only. ',retrieve?button('Go to retrieval',()=>reveal(retrieve),'btn small'):null));
    }
    const tabs=body.querySelector('.sc-sample .sc-series-tabs');
    if(tabs)tabs.after(actions,status);
    else head.append(actions,status);
    if(sameResult){
      const opened=new Set([...panel.querySelectorAll('details[open][data-reading]')].map(d=>d.dataset.reading));
      for(const d of body.querySelectorAll('details[data-reading]'))d.open=opened.has(d.dataset.reading);
    }
    panelProject=query;panelContext=context;panelSample=sample;
    panel.replaceChildren(head, body);
    if(editing)keepNote.focus({preventScroll:true});
    if(discovery?.stations?.length||sample)showProjectMap();
    if (!dirty) {
      if(selectedId==='grdc_discharge') mapApi?.setStations(grdc.stations,grdc.selected);
      else mapApi?.setStations(discovery?.stations || (sample ? [sample.station] : []), selectedStationId,stationHazard());
    }
  }
  function grdcSummary(){
    return SiteShortlist.stationSummary('grdc_discharge','',{stations:grdc.stations,complete:!grdc.catalogue.skipped},query);
  }
  function snotelSummary(stations){
    const coverage=SiteShortlist.stationSummary('nrcs_snotel_daily_swe','',{stations,complete:true},query);
    const conflicts=stations.filter(s=>s.wteqPeriod);
    if(conflicts.length){
      const {sourceUrl,checkedAt,sourceSha256}=data.snotelStations.wteqPeriods;
      coverage.wteqConflicts=conflicts.map(({id,start,end,wteqPeriod})=>({id,start,end,wteqPeriod}));
      coverage.wteqSource={sourceUrl,checkedAt,sourceSha256};
      coverage.summary+=' Station dates and daily WTEQ dates disagree for '+conflicts.length+
        (conflicts.length===1?' site.':' sites.')+' Check the NRCS values and flags before using or excluding these records.';
      if(conflicts.some(s=>s.end&&query.start>s.end))coverage.summary+=' An open WTEQ end cannot confirm readings after closure.';
    }
    return coverage;
  }
  function renderGrdcCatalogue(body, product) {
    const card=node('section',{class:'sc-access-route','aria-label':'GRDC station catalogue'},node('h3',{},'Check GRDC stations'));
    const picker=node('input',{type:'file',id:'sc-grdc-file',accept:'.html,.htm,.xlsx,.csv,.tsv,.txt'});
    picker.disabled=dirty;
    const controls=node('div',{},p('Save the GRDC station map as HTML, or download a station workbook from the portal. Choose the file here to check the project footprint.','sc-access-summary'),
      node('div',{class:'sc-source-links'},link('https://grdc.bafg.de/data/database_statistics/station_maps/','GRDC station map ↗'),link('https://portal.grdc.bafg.de/','Catalogue workbook ↗')),
      node('label',{for:'sc-grdc-file',class:'sc-label'},'Station map, workbook or CSV'),picker);
    if(grdc.catalogue) card.append(node('details',{class:'sc-disclosure'},node('summary',{},'Change catalogue file'),controls));
    else card.append(controls);
    picker.addEventListener('change',async()=>{
      const file=picker.files[0];if(!file)return;
      const token=++grdc.generation,scope=evidenceScope();
      for(const key of projectEvidence.keys())if(key.startsWith('grdc_discharge/'))projectEvidence.delete(key);
      Object.assign(grdc,{busy:true,error:'',catalogue:null,query:null,stations:[],selected:'',page:0});renderPanel();
      try{
        const catalogue=await GrdcCatalogue.read(file);
        if(token===grdc.generation){grdc.catalogue=catalogue;grdc.scope=scope;}
      }catch(e){if(token===grdc.generation)grdc.error=e.message;}
      if(token!==grdc.generation)return;
      grdc.busy=false;
      if(selectedId==='grdc_discharge'){
        renderPanel();renderOverview();
        if(!dirty&&grdc.stations.length)showProjectMap();
      }
    });
    if(grdc.busy)card.append(p('Reading catalogue…','sc-status-line'));
    if(grdc.error)card.append(node('p',{role:'alert',class:'sc-error'},grdc.error));
    if(grdc.catalogue){
      if(grdc.query!==query){
        grdc.stations=GrdcCatalogue.match(grdc.catalogue,query,SiteGeometry);grdc.query=query;grdc.selected='';grdc.page=0;
        const coverage=grdcSummary();
        rememberEvidence('grdc_discharge',grdc.scope,{level:coverage.matching?2:0,label:coverage.summary,coverage,
          detail:'Imported GRDC catalogue only. Check station years and available discharge values separately.'});
      }
      const {name,skipped,stations}=grdc.catalogue, matches=grdc.stations;
      card.append(node('p',{class:'sc-status-line',role:'status'},node('strong',{},grdcSummary().summary),' Checked listed years for '+stations.length.toLocaleString()+' stations in '+name+'.'+(skipped?' Skipped '+skipped+' invalid rows.':'')));
      if(matches.length){
        const pageStart=grdc.page*grdcPageSize, list=node('ul',{class:'sc-grdc-list','aria-label':'Matching GRDC stations'});
        for(const s of matches.slice(pageStart,pageStart+grdcPageSize)){
          const distance=query.mode==='area'&&s.relation==='inside'?'Inside project area':s.distanceKm.toLocaleString(undefined,{maximumFractionDigits:1})+(query.mode==='area'?' km from boundary':' km from point');
          const periods=s.periods.filter(p=>p.kind!=='Record'||s.periods.length===1).map(p=>p.kind+' '+(p.endBand?'ended '+p.endBand:(p.start||'?')+'–'+(p.end||'?'))).join(' · ');
          const name=[s.id,s.name,s.river].filter(Boolean).join(' · ');
          const choose=button(name,()=>{grdc.selected=s.id;mapApi?.setStations(matches,s.id);for(const b of list.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b===choose));},'sc-grdc-station',{'aria-pressed':String(grdc.selected===s.id)});
          list.append(node('li',{},choose,node('small',{},[distance,s.dateState,periods].filter(Boolean).join(' · '))));
        }
        card.append(list);
        if(matches.length>grdcPageSize){
          const pager=node('div',{class:'sc-station-pager'},button('Previous',()=>{grdc.page--;renderPanel();}),node('span',{},(pageStart+1)+'–'+Math.min(pageStart+grdcPageSize,matches.length)+' of '+matches.length),button('Next',()=>{grdc.page++;renderPanel();}));
          pager.firstElementChild.disabled=grdc.page===0;pager.lastElementChild.disabled=pageStart+grdcPageSize>=matches.length;card.append(pager);
        }
        const copy=button('Copy matching station numbers',async()=>{
          const ids=matches.map(s=>s.id).join(', ');
          try{await navigator.clipboard.writeText(ids); copy.textContent='Station numbers copied';}
          catch{const field=node('textarea',{'aria-label':'Matching GRDC station numbers',readonly:''});field.value=ids;copy.replaceWith(field);field.select();}
        });
        card.append(node('div',{class:'sc-source-links'},copy,link('https://portal.grdc.bafg.de/','Open GRDC station portal ↗')));
        card.append(p('Paste the numbers in “Station Name or Number” to inspect discharge. Catalogue years can include gaps.', 'sc-access-output-note'));
      }else card.append(p('No stations in this file meet the submitted distance or boundary.','sc-access-output-note'));
    }
    card.append(node('details',{class:'sc-disclosure'},node('summary',{},'Station licence and consent requirements'),prose(product.license_notes,'sc-access-output-note')));
    body.append(card);
  }
  function cancelAccessPending() {
    accessGeneration++; accessController?.abort(); accessController = null; accessLoading = false;
  }
  function clearAccessState() {
    cancelAccessPending(); accessPlan = null; accessFileResult = null; accessOptions = {}; accessError = ''; lakeFilter = ''; showAllLakes=false; fileSearch = ''; filePage = 0; selectedFileKeys.clear();openScenes.clear();
    fileBatchSource = null; fileBatchPlan = null;
  }
  function accessBlocked() {return dirty || resultFor(selectedId)?.status === 'excluded';}
  function prepareAccess(forDiscovery = false) {
    if (accessBlocked()) return false;
    explicitSelection=true;
    cancelAccessPending(); accessError = ''; fileSearch = ''; filePage = 0; selectedFileKeys.clear();openScenes.clear();
    try {
      accessPlan = window.SiteAccess.prepare(selectedId, query, accessOptions,hazardFilter,measurementId);
      accessFileResult = accessPlan.errors?.length?null:{origin: 'prepared', files: accessPlan.files || [], notes: accessPlan.notes || [], complete: null, cursor: null, requests: []};
      if (accessPlan.errors?.length) accessError = accessPlan.errors.join(' ');
      announce.textContent = accessError || (forDiscovery ? 'Searching provider file metadata…' : 'Download steps are ready. Follow the provider links or the displayed script instructions.');
    } catch (error) {accessPlan = null; accessFileResult = null; accessError = userError(error) || 'The project request could not be prepared.';}
    if(!forDiscovery || accessError)renderPanel();
    if (!forDiscovery && accessPlan && !accessError) reveal(document.getElementById('sc-access-output-title'));
    return !!accessPlan && !accessError;
  }
  function lakePicker(option, select) {
    const searchId='sc-lake-search';
    const search=node('input',{id:searchId,type:'search',class:'sc-search',value:lakeFilter,placeholder:'Type a lake name'});
    const lakes=option.choices.filter(c=>c.value);
    const local=SiteAccess.projectLakes(query), byLake=new Map(local.map(r=>[r.choice.value,r.basis]));
    const all=node('input',{type:'checkbox',id:'sc-all-lakes'});all.checked=showAllLakes;
    const normalize=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[_-]/g,' ').trim();
    function fill() {
      const needle=normalize(search.value);
      select.replaceChildren(node('option',{value:''},needle?'Choose a matching lake…':'Choose a lake…'));
      const available=showAllLakes?lakes:lakes.filter(c=>byLake.has(c.value));
      const names=c=>[c.label,c.value.split('/')[1],data.monitoredLakeOutlines?.lakes[c.value]?.name||''].map(normalize);
      const matches=available.filter(c=>!needle||names(c).some(n=>n.includes(needle)));
      const current=lakes.find(c=>c.value===accessOptions.lakeTarget);
      if(current&&!matches.includes(current))select.append(node('option',{value:current.value},'Selected · '+current.label));
      for(const c of matches){
        const alias=data.monitoredLakeOutlines?.lakes[c.value]?.name;
        select.append(node('option',{value:c.value},c.label+(alias&&normalize(alias)!==normalize(c.label)?' ('+alias+')':'')+(byLake.has(c.value)?' · '+byLake.get(c.value):'')));
      }
      if(!matches.length)select.firstChild.textContent=showAllLakes?'No matching lakes':'No matching lake in this project search area';
      select.value=accessOptions.lakeTarget || '';
    }
    all.addEventListener('change',()=>{showAllLakes=all.checked;if(!showAllLakes&&!byLake.has(accessOptions.lakeTarget)){select.value='';select.dispatchEvent(new Event('change'));}else fill();});
    search.addEventListener('input',()=>{lakeFilter=search.value;fill();});
    fill();
    const selectedField=node('div',{class:'sc-field'},node('label',{for:select.id},option.label),select);
    if(accessOptions.lakeTarget)selectedField.append(p('CDS request group · '+accessOptions.lakeTarget.split('/')[0],'sc-muted'));
    return [node('div',{class:'sc-field'},node('label',{for:searchId},'Find a lake'),search,
      node('label',{for:all.id,class:'sc-lake-toggle'},all,' Show all '+lakes.length+' monitored lakes'),
      p(local.length+' project '+(local.length===1?'match':'matches')+' using mapped outlines, provider bounds or lake centers. A provider center can fall outside mapped water. Confirm the altimeter track and observation dates.','sc-muted')),selectedField];
  }
  function renderAccess(body, product, screening) {
    const saved = projectFileSearches.get(selectedId);
    if (!accessPlan && !accessError && saved) {
      accessPlan = saved.plan; accessFileResult = saved.result;
      accessOptions = {...saved.options}; accessError = saved.error;
    }
    const profile = accessProfile(selectedId,query), blocked = accessBlocked();
    const card = node('section', {class: 'sc-access-route', 'aria-label': 'Dataset access route'},
      node('div', {class: 'sc-access-route-heading'}, node('h3', {}, 'Access this dataset'), node('span', {class: 'sc-access-chip ' + profile.kind}, accessLabels[profile.kind] || profile.label)),
      prose(profile.auth, 'sc-access-summary'));
    if(profile.accessNotice)card.append(prose(profile.accessNotice,'sc-callout sc-access-notice'));
    const verification = profile.verification || {};
    const delivery = node('details', {class: 'sc-disclosure','data-reading':'delivery'}, node('summary', {}, 'Delivery, scale and verification'),
      prose(profile.summary || 'Follow the documented provider route.'), prose((verification.label || 'Verification status not supplied') + (verification.checkedAt ? ' · reviewed ' + verificationDate(verification.checkedAt) : ''), 'sc-access-verification'),
      node('dl', {class: 'sc-facts sc-access-facts'}, fact('Spatial delivery', profile.spatialDelivery), fact('Temporal delivery', profile.temporalDelivery)));
    const scope = screening.status === 'excluded' ? 'This project falls outside the documented coverage. Check the extent with the provider.'
      : screening.partial ? 'Partial overlap. '+screening.spatial+' · '+screening.temporal+'. Check the covered intervals and footprint.'
      : lookupStatus(screening.status) ? 'Check local coverage and valid values in the provider files.'
      : 'Metadata overlap is separate from data access. Provider files can cover a broader domain or period; no polygon clipping or silent date trimming is applied here.';
    if(profile.referenceInspection){
      const sample=profile.referenceInspection;
      delivery.append(node('p',{},node('strong',{},'Earlier catalog inspection · '+sample.level+'. '),sample.scope+' '+sample.flagPolicy+' ',link(sample.source,'Sample source · '+sample.checkedAt)));
    }
    if (screening.status === 'excluded' || screening.partial || lookupStatus(screening.status)) card.append(p(scope, 'sc-access-scope'));
    else delivery.append(p(scope));
    if (Array.isArray(profile.options) && profile.options.length) {
      const choices = node('div', {class: 'sc-access-options'});
      for (const option of profile.options) {
        const id = 'sc-access-option-' + option.key;
        if (accessOptions[option.key] === undefined) accessOptions[option.key] = option.value;
        const select = node('select', {id, class: 'sc-select'});
        select.addEventListener('change', () => {accessOptions[option.key] = select.value; projectFileSearches.delete(selectedId); cancelAccessPending(); accessPlan = null; accessFileResult = null; accessError = ''; filePage = 0; fileSearch = ''; selectedFileKeys.clear(); renderPanel();
          if(selectedId==='spei_gd_v2'&&option.key==='window'){updateSharedProject();saveRecent();}
          document.getElementById(id)?.focus({preventScroll: true});});
        if (option.key==='lakeTarget') {
          choices.append(...lakePicker(option,select));
          delivery.append(p('The project list uses a mapped lake outline when available, then provider bounds or a representative center. A match identifies a candidate lake. Verify the altimetry track and dates.'),
            link('https://cds.climate.copernicus.eu/datasets/satellite-lake-water-level?tab=download','CDS monitored lake locations ↗'), ' · ',
            link('https://climate.esa.int/en/projects/lakes/data/','ESA Lakes CCI reference bounds ↗'),
            p('Generalized outlines use Natural Earth and HydroLAKES v1.0 (Messager et al., 2016). Some HydroLAKES matches identify an unnamed polygon containing the provider center.'),
            link('https://doi.org/10.1038/ncomms13603','HydroLAKES source ↗'),' · ',link('https://creativecommons.org/licenses/by/4.0/','CC BY 4.0 ↗'));
        } else {
          for (const choice of option.choices || []) select.append(node('option', {value: choice.value}, choice.label));
          select.value = String(accessOptions[option.key] ?? '');
          const field=node('div', {class:'sc-field'},node('label',{for:id},option.label),select);
          const multiSensor=option.key==='mrmsField'&&selectedId==='mrms_multisensor_qpe';
          if (multiSensor || (option.key==='stationTriplet' && select.value)) {
            const detail=p(multiSensor
              ? (select.value?select.value.split('/')[1]+' · ':'')+'Pass 1 arrives earlier. Pass 2 can include more gauge reports.'
              : select.selectedOptions[0].textContent,'sc-access-output-note');
            detail.id=id+'-detail';select.setAttribute('aria-describedby',detail.id);field.append(detail);
          }
          choices.append(field);
        }
      }
      card.append(choices);
      if(profile.strategy==='awdb-daily'){
        const stations=profile.stationDirectory,other=stations.filter(s=>s.dateState==='outside_period');
        card.append(node('p',{class:'sc-status-line'},node('strong',{},snotelSummary(stations).summary)),
          p('The NRCS directory was checked '+data.snotelStations.directoryCheckedAt.slice(0,10)+'. Station operating dates do not confirm daily SWE values. Check the response for gaps.','sc-access-output-note'));
        if(other.length)card.append(node('details',{class:'sc-disclosure',...(other.length===stations.length&&other.length<=5?{open:''}:{})},
          node('summary',{},'Outside your dates ('+other.length+')'),node('ul',{},other.map(s=>node('li',{},s.label)))));
      }
    }
    const actions = node('div', {class: 'sc-access-actions'});
    const primaryLabel = profile.canDiscover ? 'Find matching provider files' : profile.kind === 'files' ? 'Show download files' : profile.kind === 'external' ? 'Show provider steps' : 'Show download steps';
    const primary = button(accessFileResult?.origin === 'discovered' && profile.canDiscover ? 'Start a new file search' : primaryLabel, () => profile.canDiscover ? discoverAccessFiles(false) : prepareAccess(false), 'btn primary small', {id: 'sc-prepare-access'});
    primary.disabled = blocked || accessLoading || !window.SiteAccess || (profile.strategy==='awdb-daily' && !accessOptions.stationTriplet);
    actions.append(primary, link(profile.docsUrl || product.documentation_url, 'Access documentation ↗', 'btn small'));
    if (selectedId==='usdm_weekly_drought') actions.append(link(data.sources.USDM_ISLAND_ASSESSMENTS.url,'U.S. Virgin Islands assessments ↗','btn small'),
      link(data.sources.USDM_PACIFIC_ASSESSMENTS.url,'U.S.-affiliated Pacific island assessments ↗','btn small'));
    card.append(actions, delivery);
    if (accessLoading) card.append(node('div', {class: 'sc-loading', role: 'status'}, 'Searching provider file metadata…', button('Cancel', () => {accessController?.abort();}, 'btn small')));
    if (accessError) card.append(node('div', {class: 'sc-error', role: 'alert'}, accessError, accessFileResult?.files?.length ? ' Previously listed files remain visible; this does not establish complete availability.' : accessFileResult?.origin === 'discovered' ? ' No provider files are loaded. This does not establish that no data exist.' : ''));
    // A first search has a request plan but no provider response yet. On
    // continuation, keep the earlier pages visible until the next reply.
    if (accessPlan && !accessPlan.errors?.length && !(accessLoading && accessFileResult?.origin==='prepared')) {
      if(profile.kind === 'request' && !accessPlan.files?.length){
        const plannedRequests=accessPlan.manifest?.requests || [];
        const count=profile.strategy==='mrms'?plannedRequests.reduce((sum,request)=>sum+(request.initialDateListings||0),0):plannedRequests.length;
        const unit=['daily-template','ims-daily-template','erddap'].includes(profile.strategy)?'prepared file request':profile.strategy==='mrms'?'initial daily archive listing':'prepared provider request';
        card.append(node('div',{class:'sc-transfer-summary'},node('strong',{},'Total transfer size: unknown'),
          p(count+' '+unit+(count===1?'':'s')+'. '+(profile.strategy==='mrms'?'More pages may follow. Check file counts and sizes in the listing before downloading.'
            :profile.strategy==='awdb-daily'?'Links use your chosen station and dates.':'Review the selection before downloading. No data have been transferred.'),'sc-access-output-note')));
      }
      card.append(renderAccessGuide(profile, blocked));
      if (accessFileResult && (profile.kind === 'files' || profile.canDiscover || accessFileResult.files.length)) card.append(renderAccessFiles(profile, blocked));
      const guide = SiteAccessGuide.forPlan(profile, accessPlan, accessPlatform);
      if (guide.direct && guide.scriptName) card.append(node('details', {class:'sc-disclosure sc-batch-guide'}, node('summary', {}, profile.strategy==='awdb-daily' ? 'Download multiple years with Python' : 'Optional: download these files with Python'), renderScriptGuide(guide, blocked)));
      const optional = node('details', {class:'sc-disclosure sc-optional-exports'}, node('summary', {}, 'Optional project records and request details'),
        p('These files document the request. They are not downloaded scientific data, are not required by the Python script, and are not a universal provider upload format.', 'sc-access-output-note'));
      for (const artifact of accessPlan.artifacts || []) {
        if (artifact.name.endsWith('.py')) continue;
        const role = artifact.role || 'instructions';
        const label = role === 'request' ? 'Save request details (JSON)' : role === 'geometry' ? 'Save project GeoJSON' : 'Save provider notes';
        optional.append(artifactDownload(artifact, label, blocked));
      }
      const manifest = button('Save access manifest', exportAccessManifest, 'btn small'); manifest.disabled = blocked || accessLoading;
      optional.append(manifest); card.append(optional);
      if (accessPlan.notes?.length) card.append(node('details', {class: 'sc-disclosure'}, node('summary', {}, 'Request qualifications'), node('ul', {}, accessPlan.notes.map(note => node('li', {}, note)))));
    }
    body.append(card);
  }
  function artifactDownload(artifact, label, blocked) {
    const preparedPlan=accessPlan;
    const save=button(label,()=>{if(accessPlan===preparedPlan&&!accessBlocked()&&!preparedPlan.errors?.length)download(artifact.text,artifact.mime,artifact.name);},'btn small');
    save.disabled=blocked;
    return node('div',{class:'sc-access-artifact'},node('div',{},node('strong',{},artifact.name)),save);
  }
  function commandBlock(command, blocked, isCurrent = () => !accessBlocked()) {
    const code=node('code',{},command.text);
    const copy=button('Copy command',async()=>{
      if(!isCurrent())return;
      try{await navigator.clipboard.writeText(command.text);copy.textContent='Copied';}
      catch(_){const range=document.createRange();range.selectNodeContents(code);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);copy.textContent='Selected — press Ctrl/Cmd+C';}
    },'btn small');copy.disabled=blocked;
    return node('div',{class:'sc-command'},node('strong',{},command.label),node('pre',{},code),copy);
  }
  function renderScriptGuide(guide, blocked) {
    const script=accessPlan.artifacts.find(a=>a.name===guide.scriptName);
    const section=node('section',{class:'sc-script-guide','aria-label':'Run the Python download script'});
    section.append(p('This script already contains your selections. You do not need to edit code or load a JSON request file.','sc-access-output-note'),
      node('ol',{},guide.scriptSteps.map(step=>node('li',{},step))));
    const select=node('select',{id:'sc-python-platform',class:'sc-select','aria-label':'Python command for your computer'});
    for(const [value,label] of [['windows','Windows (py -3)'],['unix','macOS / Linux (python3)'],['path','Python on PATH (python)']])select.append(node('option',{value},label));
    select.value=accessPlatform;select.onchange=()=>{accessPlatform=select.value;renderPanel();document.getElementById('sc-python-platform')?.focus({preventScroll:true});};
    section.append(node('label',{for:'sc-python-platform'},'Commands for your computer'),select,
      node('ul',{class:'sc-script-requirements'},guide.requirements.map(s=>node('li',{},s))),
      node('div',{class:'sc-access-actions'},guide.links.map(l=>link(l.url,l.label+' ↗','btn small'))),
      artifactDownload(script,'Download Python script',blocked),...guide.commands.map(c=>commandBlock(c,blocked)),
      node('div',{class:'sc-expected-output'},node('strong',{},'What you get'),p(guide.scriptResult)));
    if(guide.transferNote){
      const choices=guide.requiresTransferChoice?node('section',{'aria-label':'Choose transfer scope'},node('h4',{},'Choose what to download')):node('details',{class:'sc-disclosure'},node('summary',{},'Transfer choices after reviewing sizes'));
      choices.append(commandBlock(guide.confirmationCommand,blocked),commandBlock(guide.confirmAllCommand,blocked));
      section.append(p(guide.transferNote,'sc-transfer-summary'),choices);
    }
    return section;
  }
  function renderAccessGuide(profile, blocked) {
    const guide=SiteAccessGuide.forPlan(profile,accessPlan,accessPlatform);
    const project='Project: '+(query.mode==='area'?(query.areaName||'Project area')+' (original footprint retained in project GeoJSON)':query.lat+', '+query.lon)+'\nRequested dates: '+query.start+' through '+query.end;
    const section=node('section',{class:'sc-access-output sc-next-steps','aria-label':'How to get the data'},node('h4',{id:'sc-access-output-title',tabindex:'-1'},guide.title),p(project,'sc-project-context'));
    const gaps=accessPlan.uncoveredIntervals||[];
    if(gaps.length){
      const grid=profile.strategy==='grid';
      const summary=grid?'No indexed file for '+gaps.length+(gaps.length===1?' period':' periods')
        :gaps.length+(gaps.length===1?' date skipped':' dates skipped')+' in this request';
      section.append(node('details',{class:'sc-disclosure sc-request-gaps'},node('summary',{},summary),
        node('ul',{},gaps.map(gap=>node('li',{},node('strong',{},gap.start===gap.end?gap.start:gap.start+' to '+gap.end),gap.reason?' · '+gap.reason:''))),
        p(grid?'Check the provider directory for newer files.':'Your project dates stay the same. The manifest lists these gaps.')));
    }
    if(guide.external){
      const providerAction=rules[profile.productId]?.station_lookup_label || 'Open provider workflow';
      section.append(p('Enter these selections at the provider.','sc-access-output-note'),
        link(guide.providerUrl,providerAction+' ↗','btn primary small'),
        ...guide.links.map(l=>link(l.url,l.label+' ↗','btn small')),node('ol',{},guide.steps.map(s=>node('li',{},s))));
      if(guide.remainingChoices.length)section.append(node('strong',{},'Still to select with the provider'),node('ul',{},guide.remainingChoices.map(s=>node('li',{},s))));
      const geometry=accessPlan.artifacts.find(a=>a.role==='geometry');if(geometry)section.append(artifactDownload(geometry,'Save project GeoJSON',blocked));
      section.append(p(guide.result));
    }else if(guide.direct){
      section.append(node('ol',{},guide.steps.map(s=>node('li',{},s))),p(guide.result,'sc-access-output-note'));
      if(!accessLoading&&!accessFileResult?.files?.length&&profile.strategy!=='awdb-daily')section.append(link(guide.providerUrl,'Check the provider archive ↗','btn small'));
      for(const l of guide.links.filter(l=>!l.url.includes('python.org'))){
        const action=blocked&&profile.strategy==='awdb-daily'?button(l.label,()=>{},'btn small',{disabled:''}):link(l.url,l.label+' ↗','btn small');
        section.append(action);
      }
    }else if(guide.scriptName){
      if(profile.strategy==='mrms')section.append(p('Without Python: open the bucket browser, then choose the selected domain, field/pass and each date folder (YYYYMMDD). The link is not prefilled.'),link(guide.providerUrl,'Browse MRMS files ↗','btn primary small'));
      section.append(renderScriptGuide(guide,blocked),node('details',{class:'sc-disclosure'},node('summary',{},'Prefer the provider website?'),
        p('Use the provider tools to choose this product, location and dates manually. Availability and required selections depend on the provider; this link is not prefilled.'),link(guide.providerUrl,'Open provider access ↗','btn small')));
    }
    const plan=accessPlan,save=button('Save these steps',()=>{if(accessPlan===plan&&!accessBlocked())download(SiteAccessGuide.text(guide,project),'text/plain',profile.productId+'_how_to_download.txt');},'btn small');save.disabled=blocked;
    section.append(save);return section;
  }
  function verificationDate(value) {
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) ? new Date(timestamp).toISOString().slice(0, 10) + ' UTC' : String(value);
  }
  const fileSize=SiteAccessGuide.fileSize;
  function fileSelectionKey(file) {return String(file.id || '') + '\n' + String(file.url || '');}
  function selectedFileEntries(files) {return files.map((file, index) => ({file, index})).filter(entry => selectedFileKeys.has(fileSelectionKey(entry.file)));}
  function fileSelectionCommands(script, entries, totalFiles) {
    const command = pythonLauncher() + ' ' + script.name;
    const selectedFlags = entries.length === totalFiles ? '' : ' ' + entries.map(entry => '--file ' + (entry.index + 1)).join(' ');
    return [{label: 'Preview the complete numbered file list (no transfer)', text: command},
      {label: 'Download the ' + entries.length + ' selected file' + (entries.length===1?'':'s'), text: command + ' --download' + selectedFlags + ' --confirm-transfer'}];
  }
  function renderFileSelection(files, blocked, matches=null, grouped=false) {
    const entries = selectedFileEntries(files), transfer = SiteAccess.transferSummary(entries.map(entry => entry.file));
    const amount = fileSize({sizeBytes: transfer.knownBytes, bytesApproximate: transfer.approximateCount > 0});
    const size = transfer.unknownCount ? (transfer.knownBytes ? amount + ' known + ' : '') + transfer.unknownCount + ' unknown file size' + (transfer.unknownCount===1?'':'s') : amount;
    const summary=entries.length?entries.length + ' selected link' + (entries.length===1?'':'s') + ' of ' + files.length + ' loaded · ' + transfer.fileCount + ' unique transfer' + (transfer.fileCount===1?'':'s') + ' · ' + size:'Choose files below or select a group';
    const box = node('section', {class: 'sc-file-selection', 'aria-label': 'Selected provider files'}, node('strong', {}, summary));
    function addFiles(items){
      if (accessBlocked() || accessLoading || accessFileResult?.files!==files) return;
      for(const file of items)selectedFileKeys.add(fileSelectionKey(file));
      renderPanel();
      document.getElementById('sc-clear-file-selection')?.focus({preventScroll:true});
    }
    const selectAll = button('Select all loaded files',()=>addFiles(files), 'btn small',{id:'sc-select-loaded'});
    selectAll.disabled = blocked || accessLoading || entries.length===files.length;
    const clear = button('Clear selection', () => {
      selectedFileKeys.clear();renderPanel();document.getElementById('sc-select-loaded')?.focus({preventScroll:true});
    }, 'btn small', {id: 'sc-clear-file-selection'});
    const actions=node('div',{class:'sc-access-actions'});
    if(matches&&matches.length<files.length){
      const extra=matches.filter(f=>!selectedFileKeys.has(fileSelectionKey(f)));
      const label=grouped?'Add layers from matching scenes':'Add matching files';
      const add=button(label+' ('+extra.length+')',()=>addFiles(extra),'btn small');
      add.disabled=blocked||accessLoading||!extra.length;
      actions.append(add);
      const hidden=entries.length-(matches.length-extra.length);
      if(hidden)box.append(p(hidden+' selected outside this filter.','sc-access-output-note'));
    }
    actions.append(selectAll);
    if(entries.length)actions.append(clear);
    box.append(actions);
    if (!entries.length) return box;
    if (fileBatchSource !== files) {
      fileBatchSource = files;
      try {fileBatchPlan = SiteAccess.fileScript ? SiteAccess.fileScript(selectedId, files) : {artifact: null, reason: 'A batch downloader is not available for this file list. Use the individual provider links.'};}
      catch (error) {fileBatchPlan = {artifact: null, reason: userError(error) || 'A batch downloader could not be prepared.'};}
    }
    const script = fileBatchPlan?.artifact;
    if (!script) {box.append(p(fileBatchPlan?.reason || 'Use the selected individual provider links.', 'sc-access-output-note')); return box;}
    const current = () => accessFileResult?.files === files && !accessBlocked() && !accessLoading && !accessPlan?.errors?.length;
    const save = button('Download Python script for this file list', () => {if (current()) download(script.text, script.mime, script.name);}, 'btn small'); save.disabled = blocked || accessLoading;
    const commands = fileSelectionCommands(script, entries, files.length);
    const steps = ['Save the script and open a terminal in its folder. Use Python 3.10 or later. No extra packages are needed.',
      'Preview all '+files.length+' file links. The command uses their original numbers, even when you filter the list.',
      'Check sizes, extents and terms. The script saves original files and records each transfer or failure.'];
    box.append(node('details', {class: 'sc-disclosure sc-selected-file-script','data-reading':'selected-script'}, node('summary', {}, 'Download the selected files with Python'),
      node('ol', {}, steps.map(step => node('li', {}, step))), link('https://www.python.org/downloads/', 'Get Python ↗'), platformSelect('sc-file-python-platform'), save,
      ...commands.map(command => commandBlock(command, blocked || accessLoading, current))));
    return box;
  }
  function renderAccessFiles(profile, blocked) {
    const files = accessFileResult.files || [], grouped=Array.isArray(accessFileResult.scenes);
    const filtered = grouped ? SiteStacAccess.groupScenes(accessFileResult.scenes,files,fileSearch)
      : files.filter(file => !fileSearch || [file.name, file.id, file.version, file.start, file.end].join(' ').toLowerCase().includes(fileSearch.toLowerCase()));
    const pageSize = 20, pages = Math.max(1, Math.ceil(filtered.length / pageSize)); filePage = Math.min(filePage, pages - 1);
    const missing = [];
    if (accessFileResult.missingAssets > 0) missing.push('Missing layer links · '+accessFileResult.missingAssets);
    if (accessFileResult.missingLinksTotal > 0) missing.push('Records without a file link · '+accessFileResult.missingLinksTotal);
    const scope = accessFileResult.origin === 'prepared' ? 'Links prepared for your selection. The provider may have more files.'
      : accessFileResult.complete ? 'Metadata search complete. File contents have not been checked.'
      : accessFileResult.cancelled ? 'Search cancelled. Previously loaded links are still available.'
      : accessFileResult.paginationComplete && !accessFileResult.cursor ? 'All metadata pages reviewed. The file list is incomplete. '+missing.join('. ')
      : 'Search incomplete. More matching records may remain.';
    const section = node('section', {class: 'sc-provider-files', 'aria-label': 'Provider file links'}, node('div', {class: 'sc-provider-files-heading'}, node('h4', {}, 'Provider file links'), node('strong', {}, files.length + ' loaded')), p(scope, 'sc-access-output-note'));
    if(accessFileResult.footprintWarning){
      section.append(p(accessFileResult.footprintWarning,'sc-callout'));
      const uncertain=accessFileResult.unresolvedScenes||[];
      if(uncertain.length)section.append(node('details',{class:'sc-disclosure'},node('summary',{},'Check withheld scene locations ('+uncertain.length+')'),
        node('ul',{},uncertain.map(scene=>node('li',{},link(scene.itemUrl,scene.itemId+' ↗','source-link'))))));
    }
    const coverage=SiteAccess.fileCoverage(selectedId,files,query,accessFileResult);
    const summary=node('div',{class:'sc-file-summary'});
    if(coverage.assessed&&files.length){
      const unit=coverage.requestedIntervals===1?coverage.unit.replace(/s$/,''):coverage.unit;
      const count=coverage.listedIntervals+' of '+coverage.requestedIntervals+' '+unit+' listed';
      const range=(a,b)=>a===b?a:a.slice(0,10)===b.slice(0,10)?a+' to '+b.slice(11):a+' to '+b;
      const span=range(coverage.firstListed,coverage.lastListed);
      const gaps=coverage.missingIntervals;
      const info=node('div',{class:'sc-file-time-coverage'+(gaps.length?' sc-file-caution':'')},node('strong',{},count),
        span?p(span.replace(/T/g,' '),'sc-access-output-note'):null,
        prose(coverage.qualification,'sc-access-output-note'),
        !coverage.searchComplete?p('Prepared or partial list. Additional files may cover these dates.','sc-access-output-note'):null);
      if(gaps.length)info.append(node('details',{class:'sc-disclosure'},
        node('summary',{},'Unlisted '+(coverage.unlistedIntervals===1?'interval':'intervals')+' ('+coverage.unlistedIntervals+')'),
        node('ul',{},gaps.slice(0,10).map(g=>node('li',{},range(g.start,g.end).replace(/T/g,' ')))),
        gaps.length>10?p('Showing the first 10 ranges. Save the access manifest for the full list.'):null));
      summary.append(info);
    }else if(files.length)summary.append(p(coverage.reason,'sc-access-output-note sc-file-time-coverage'));
    const spatialText = file => file.spatialDelivery || profile.spatialDelivery || 'Spatial delivery not supplied; inspect provider metadata.';
    const verificationText = file => file.verificationLabel || 'A file link or metadata listing does not verify its scientific contents.';
    const commonSpatial = files.length > 1 && files.every(file => spatialText(file) === spatialText(files[0])) ? spatialText(files[0]) : null;
    const commonVerification = files.length > 1 && files.every(file => verificationText(file) === verificationText(files[0])) ? verificationText(files[0]) : null;
    if (files.length) {
      const transfer = SiteAccess.transferSummary(files);
      const amount = fileSize({sizeBytes: transfer.knownBytes, bytesApproximate: transfer.approximateCount > 0});
      const total = transfer.unknownCount ? (transfer.knownBytes ? amount + ' known · ' : '') + transfer.unknownCount + ' unknown file size'+(transfer.unknownCount===1?'':'s') : 'Total transfer · ' + amount;
      summary.append(node('div', {class: 'sc-file-total'+(transfer.requiresConfirmation?' sc-file-caution':'')}, node('strong', {}, total),
        p(transfer.fileCount+' unique transfer'+(transfer.fileCount===1?'':'s')+' across all pages and filters. Files retain their original extent.', 'sc-access-output-note'),
        transfer.requiresConfirmation ? p('Review file sizes before downloading.', 'sc-access-output-note') : null));
      section.append(summary);
      if (commonSpatial || commonVerification) section.append(node('details', {class: 'sc-disclosure sc-common-file-notes'}, node('summary', {}, 'File extent and verification'), commonSpatial ? p(commonSpatial) : null, commonVerification ? p(commonVerification) : null));
    }
    const searchFiles = node('input', {id: 'sc-file-search', class: 'sc-search', type: 'search', placeholder: grouped?'Filter scenes and layers…':'Filter names, dates or versions…', value: fileSearch, 'aria-label': 'Search loaded provider files'});
    searchFiles.addEventListener('input', () => {const caret = searchFiles.selectionStart; fileSearch = searchFiles.value; filePage = 0; renderPanel(); const restored = document.getElementById('sc-file-search'); restored?.focus({preventScroll: true}); restored?.setSelectionRange(caret, caret);});
    if (files.length || filtered.length || fileSearch) section.append(searchFiles);
    if (files.length) section.append(renderFileSelection(files,blocked,fileSearch?(grouped?filtered.flatMap(scene=>scene.files):filtered):null,grouped));
    const list = node('div', {class: 'sc-file-list'});
    function fileRow(file) {
      const fileIndex = files.indexOf(file), key = fileSelectionKey(file), checkboxId = 'sc-file-pick-' + fileIndex;
      const checkbox = node('input', {type: 'checkbox', id: checkboxId, 'data-file-index': fileIndex + 1}); checkbox.checked = selectedFileKeys.has(key); checkbox.disabled = blocked || accessLoading;
      checkbox.addEventListener('change', () => {if (accessBlocked() || accessLoading) return; if (checkbox.checked) selectedFileKeys.add(key); else selectedFileKeys.delete(key); renderPanel(); document.getElementById(checkboxId)?.focus({preventScroll: true});});
      const period = file.start && file.start===file.end?file.start:file.start || file.end ? (file.start || 'Unknown start') + ' → ' + (file.end || 'Unknown end') : 'Not established by asset metadata';
      const fileAction=file.role==='checksum'?'Open checksum ↗':file.authRequired?'Sign in / open data ↗':'Download / open data ↗';
      let open = blocked || accessPlan?.errors?.length ? button(fileAction, () => {}, 'btn small', {disabled: '', 'aria-disabled': 'true'}) : link(file.url, fileAction, 'btn primary small');
      if (open.tagName === 'SPAN') open = button('No provider data URL listed', () => {}, 'btn small', {disabled: ''});
      if (open.tagName === 'A') {
        const listing = accessFileResult;
        open.setAttribute('aria-label', fileAction + ' · ' + (file.name || file.id || 'listed data file'));
        open.addEventListener('click', event => {if (accessBlocked() || accessFileResult !== listing || accessPlan?.errors?.length) event.preventDefault();});
      }
      const row = node('article', {class: 'sc-file-row', 'data-file-id': file.id || file.url}, node('label', {class: 'sc-file-select', for: checkboxId}, checkbox, 'Select file ' + (fileIndex + 1)), node('h5', {}, file.name || file.id || 'Provider file'),
        node('dl', {class: 'sc-file-facts'}, fact(file.associatedAcquisitionTime ? 'Asset reference period' : 'File period', period),
          fact('Transfer size', fileSize(file)), file.associatedAcquisitionTime ? fact('Associated acquisition', file.associatedAcquisitionTime) : null));
      if (file.temporalSupportNote) row.append(p(file.temporalSupportNote, 'sc-file-verification sc-period-note'));
      if (file.role === 'checksum') row.prepend(node('span', {class: 'sc-access-chip'}, 'Checksum companion'));
      const metadata = node('details', {class:'sc-disclosure'}, node('summary', {}, 'File details'),
        commonSpatial ? null : p(spatialText(file), 'sc-file-spatial'),
        node('dl', {class:'sc-file-facts'}, fact('Asset version', file.version || 'Not established'),
          file.associatedAcquisitionTime ? fact('Parent processing version', file.parentProcessingVersion || 'Not supplied') : null,
          fact('File listed', file.checkedAt ? verificationDate(file.checkedAt) : 'Not individually listed / checked')),
        commonVerification ? null : p(verificationText(file), 'sc-file-verification'));
      if (file.payloadVerifiedAt) metadata.append(p('File content check recorded: ' + verificationDate(file.payloadVerifiedAt) + '. ' + (file.payloadVerificationScope || 'See the manifest for the scope of this check.'), 'sc-file-verification'));
      row.append(metadata);
      const singleTransfer = SiteAccess.transferSummary([file]);
      const action = singleTransfer.knownBytes >= singleTransfer.byteThreshold || singleTransfer.unknownCount
        ? node('details', {class: 'sc-large-file'}, node('summary', {}, singleTransfer.unknownCount ? 'Size unknown — show provider download link' : 'Large file — show download link (' + fileSize(file) + ')'), p('This transfers the complete provider file. Check the stated extent and size before continuing.'), open)
        : open;
      row.append(node('div', {class: 'sc-file-actions'}, action,button('Keep file reference',()=>keepResult(file,document.getElementById('sc-keep-note')),'btn small',{disabled:blocked?'':undefined})));
      return row;
    }
    for(const entry of filtered.slice(filePage*pageSize,(filePage+1)*pageSize)){
      if(!grouped){list.append(fileRow(entry));continue;}
      const scene=node('details',{class:'sc-disclosure sc-scene','data-scene-id':entry.itemId},
        node('summary',{},[entry.acquiredAt||'Acquisition unknown',entry.tile||'Tile unknown',entry.parentProcessingVersion||'Processing version unknown',entry.files.length+' layers'].join(' · ')),
        p('Scene ID · '+entry.itemId));
      scene.open=openScenes.has(entry.itemId);
      scene.addEventListener('toggle',()=>{if(!scene.isConnected)return;if(scene.open)openScenes.add(entry.itemId);else openScenes.delete(entry.itemId);});
      if(entry.processingNote)scene.append(node('p',{},entry.processingNote+' ',link(SiteStacAccess.processingSource,'JRC processing guidance')));
      if(entry.sharedReferenceCount>1)scene.append(p('The reference-water file is shared by '+entry.sharedReferenceCount+' loaded scenes.'));
      if(entry.missingAssetKeys.length)scene.append(p('Missing companion layers · '+entry.missingAssetKeys.map(SiteStacAccess.layerLabel).join(', '),'sc-callout'));
      scene.append(button('Keep scene reference',()=>keepResult(null,document.getElementById('sc-keep-note'),entry),'btn small',{disabled:blocked?'':undefined}));
      for(const file of entry.files){
        const row=fileRow(file);row.prepend(node('strong',{},SiteStacAccess.layerLabel(file.assetKey)));scene.append(row);
      }
      list.append(scene);
    }
    if (!filtered.length && fileSearch) list.append(p('No matches. Clear the filter to see all results.', 'sc-status-line'),
      button('Clear filter',()=>{fileSearch='';filePage=0;renderPanel();document.getElementById('sc-file-search')?.focus();},'btn small'));
    else if (!filtered.length && !accessFileResult.footprintWarning) list.append(p(accessFileResult.complete ? 'No matching file metadata were returned. Check the provider archive or try another date.' : 'No files loaded yet. Coverage remains unknown.', 'sc-status-line'));
    section.append(list);
    const previous = button('← Previous', () => {filePage--; renderPanel(); document.getElementById('sc-file-page-status')?.focus({preventScroll: true});}, 'btn small'); previous.disabled = filePage === 0;
    const next = button('Next →', () => {filePage++; renderPanel(); document.getElementById('sc-file-page-status')?.focus({preventScroll: true});}, 'btn small'); next.disabled = filePage >= pages - 1;
    const countLabel = grouped ? (filtered.length === 1 ? ' scene' : ' scenes') : (filtered.length === 1 ? ' match' : ' matches');
    if(pages>1)section.append(node('div', {class: 'sc-station-pager'}, node('span', {id: 'sc-file-page-status', tabindex: '-1'}, filtered.length + countLabel + ' · display page ' + (filePage + 1) + ' / ' + pages), node('span', {}, previous, next)));
    const actions = node('div', {class: 'sc-access-actions'});
    if (accessFileResult.cursor) {const more = button(accessError ? 'Retry / continue file search' : 'Continue file search', () => discoverAccessFiles(true), 'btn primary small'); more.disabled = blocked || accessLoading; actions.append(more);}
    const exportLabel=files.length>1?'Save all '+files.length+' file links + manifest':files.length?'Save file link + manifest':'Save search record';
    const exportAll = button(exportLabel, exportAccessManifest, 'btn small'); exportAll.disabled = blocked || accessLoading; actions.append(exportAll); section.append(actions);
    if (accessFileResult.notes?.length) section.append(node('details', {class: 'sc-disclosure'}, node('summary', {}, 'File search scope'), node('ul', {}, accessFileResult.notes.map(note => node('li', {}, note)))));
    return section;
  }
  async function discoverAccessFiles(resume = false) {
    const scope=evidenceScope();
    if (accessBlocked() || accessLoading) return;
    const cursor = resume ? accessFileResult?.cursor : null;
    if (resume && !cursor) return;
    if (!resume) {
      projectFileSearches.delete(selectedId);
      if (!prepareAccess(true)) return;
    }
    if (resume) {cancelAccessPending(); accessError = '';}
    accessController = new AbortController(); const token = accessGeneration; accessLoading = true; renderPanel();
    try {
      const response = await window.SiteAccess.discover(selectedId, query, {signal: accessController.signal, cursor,
        ...(accessProfile(selectedId).strategy === 'cmr' ? {pageBudget: 5} : {})});
      if (token !== accessGeneration) return;
      const previous = accessFileResult || {files: [], requests: []}, files = new Map(previous.files.map(file => [file.id || file.url, file]));
      for (const file of response.files || []) files.set(file.id || file.url, {...files.get(file.id || file.url), ...file});
      const scenes=new Map([...(previous.scenes||[]),...(response.scenes||[])].map(scene=>[scene.itemId,scene]));
      accessFileResult = {origin: 'discovered', files: [...files.values()], complete: response.complete === true, paginationComplete: response.paginationComplete === true,
        ...(response.scenes||previous.scenes?{scenes:[...scenes.values()]}:{}),
        ...(response.footprintWarning||previous.footprintWarning?{
          footprintWarning:response.footprintWarning||previous.footprintWarning,
          unresolvedScenes:[...(previous.unresolvedScenes||[]),...(response.unresolvedScenes||[])]
        }:{}),
        missingAssets: response.missingAssets ?? null, missingLinksTotal: response.missingLinksTotal ?? null, cursor: response.cursor || null,
        requests: [...(previous.requests || []), ...(response.requests || [])], notes: response.notes || [], error: response.error || null, cancelled: response.cancelled === true,
        historicalBatches: [...(previous.historicalBatches || []), {fileCount: (response.files || []).length, complete: response.complete === true, notes: response.notes || [], requests: response.requests || []}]};
      rememberEvidence(selectedId,scope,SiteShortlist.fileEvidence(accessProfile(selectedId),accessFileResult,query),accessFileResult.requests);
      renderOverview();accessError = response.error?.message || '';
      if (accessFileResult.files.length || accessFileResult.scenes?.length || accessFileResult.complete || accessFileResult.cursor || accessFileResult.footprintWarning) projectFileSearches.set(selectedId,{plan:accessPlan,result:accessFileResult,options:{...accessOptions},error:accessError});
      announce.textContent = accessFileResult.files.length + ' provider files listed. ' + (accessFileResult.complete ? 'Metadata search complete for this request.' : 'Search incomplete; inspect its continuation and scope.');
    } catch (error) {
      if (token !== accessGeneration) return;
      accessError = error.name === 'AbortError' ? 'File metadata search cancelled.' : userError(error) || 'File metadata search failed.';
      accessFileResult = {...(accessFileResult || {files: [], requests: [], notes: [], cursor: null}), origin: 'discovered', complete: false, cancelled: error.name === 'AbortError', error: {message: accessError, code: error.code || error.name || 'LOOKUP'}};
      announce.textContent = accessError;
    } finally {if (token === accessGeneration) {accessLoading = false; accessController = null; renderPanel();}}
  }
  function exportAccessManifest() {
    if (accessBlocked() || accessLoading || (!accessPlan && !accessFileResult)) return;
    const product = byId.get(selectedId), evidenceIds = [...new Set([...product.evidence_ids, ...(rules[selectedId]?.evidence_ids || [])])];
    const manifest = {...(accessPlan?.manifest || {}), listedFileCoverage:accessFileResult?SiteAccess.fileCoverage(selectedId,accessFileResult.files||[],query,accessFileResult):null, uiContext: {tool: 'Climate-Hazard Dataset Inventory ' + data.meta.revision, exportedAt: new Date().toISOString(),
      catalogRevision: data.meta.revision, screeningMetadata, productId: selectedId, query, hazardGroup:hazardFilter||'all',requestedMeasurement:measurementChoice()?.[1]||null,measurementFit:measurementFitNote()||null, options: {...accessOptions}, accessCapability: accessProfile(selectedId), screening: resultFor(selectedId), screeningRule: rules[selectedId],
      sourceRecord: product, reuse:data.meta.reuse, referencedSources: Object.fromEntries(evidenceIds.filter(id => data.sources[id]).map(id => [id, data.sources[id]])),
      fileDiscovery: accessFileResult, selectedFileNumbers: selectedFileEntries(accessFileResult?.files || []).map(entry => entry.index + 1), artifacts: (accessPlan?.artifacts || []).map(artifact => ({name: artifact.name, mime: artifact.mime, role: artifact.role})), preparationErrors: accessPlan?.errors || [],
      qualification: 'Request preparation and provider file metadata are separate from actual site coverage, file download and scientific fitness. The manifest includes every loaded file, not just the current display page or search filter.'}};
    if (accessFileResult?.origin === 'discovered') {
      manifest.files = accessFileResult.files;
      manifest.transferSummary = SiteAccess.transferSummary(manifest.files);
      manifest.fileListingComplete = accessFileResult.complete === true;
      manifest.qualification = 'The file list contains all provider metadata links loaded for this project. fileListingComplete records whether the search returned a complete file list. The transfer summary groups matching URLs, versions and checksums. File contents and valid site values require inspection.';
    }
    download(JSON.stringify(manifest, null, 2) + '\n', 'application/json', accessPlan?.manifestName || selectedId + '_request_manifest.json');
  }
  function coopsStatus(station) {
    return station.coopsAvailability || {state: 'unchecked', label: 'Not checked', message: 'Six-minute product, date and datum metadata have not been checked for this station.'};
  }
  function coopsGroup(station) {
    return ['match', 'partial'].includes(coopsStatus(station).state) ? 'matching' : ['outside_period', 'product_not_listed'].includes(coopsStatus(station).state) ? 'incompatible' : 'unresolved';
  }
  function coopsCounts() {
    const stations = discovery?.stations || [];
    return {found: stations.length, matching: stations.filter(station => coopsGroup(station) === 'matching').length,
      partial: stations.filter(station => coopsStatus(station).state === 'partial').length, incompatible: stations.filter(station => coopsGroup(station) === 'incompatible').length,
      unresolved: stations.filter(station => coopsGroup(station) === 'unresolved').length, unchecked: stations.filter(station => coopsStatus(station).state === 'unchecked').length,
      previewed: stations.filter(station => station.coopsPreview?.state === 'retrieved').length};
  }
  function canPreviewCoops(station) {
    const status = coopsStatus(station);
    return ['match', 'partial'].includes(status.state) && !!status.selectedDatum && (status.availableDatums || []).some(datum => datum.code === status.selectedDatum);
  }
  function nearerUnresolvedCoops() {
    const stations = discovery?.stations || [];
    const distances = stations.filter(station => coopsGroup(station) === 'matching' && Number.isFinite(station.distanceKm)).map(station => station.distanceKm);
    if (!distances.length) return null;
    const nearestMatchKm = Math.min(...distances);
    const unresolved = stations.filter(station => coopsGroup(station) === 'unresolved' && Number.isFinite(station.distanceKm) && station.distanceKm < nearestMatchKm).sort((a,b) => a.distanceKm - b.distanceKm);
    return unresolved.length ? {nearestMatchKm, stations: unresolved} : null;
  }
  function renderCoopsSummary() {
    const counts = coopsCounts(), box = node('section', {class: 'sc-coops-summary', 'aria-label': 'CO-OPS station metadata screening'});
    const filters = node('div', {role: 'group', class: 'sc-coops-counts', 'aria-label': 'Filter stations by metadata result'});
    for (const [value, count, label] of [['all', counts.found, 'Stations found'], ['matching', counts.matching, 'Metadata matches'], ['incompatible', counts.incompatible, 'Mismatches'], ['unresolved', counts.unresolved, 'Unresolved / choose datum']]) {
      filters.append(button('', () => {coopsFilter = value; candidateDrawerOpen = true; applyStationFilter(); panel.querySelector('[data-coops-filter="' + value + '"]')?.focus({preventScroll: true});}, 'sc-coops-count', {'data-coops-filter': value, 'aria-pressed': String(coopsFilter === value)}));
      filters.lastChild.append(node('strong', {}, count), node('span', {}, label));
    }
    box.append(filters, p(counts.partial + ' partial date matches · ' + counts.unchecked + ' not yet checked · ' + counts.previewed + ' stations with a retrieved live preview. Metadata matches do not establish valid observations or site suitability.', 'sc-station-note'),
      node('p', {class: 'sc-coops-legend'}, node('span', {class: 'sc-coops-key matching'}, 'Teal: metadata match / partial'), node('span', {class: 'sc-coops-key incompatible'}, 'Gray: known mismatch'), node('span', {class: 'sc-coops-key unresolved'}, 'Amber: unresolved / datum choice / unchecked')));
    const nearer = coopsFilter === 'matching' ? nearerUnresolvedCoops() : null;
    if (nearer) {
      const closest = nearer.stations[0];
      box.append(node('div', {class: 'sc-nearer-unresolved'}, p(nearer.stations.length + ' unresolved or datum-choice candidate(s) are closer than the nearest metadata match (' + nearer.nearestMatchKm.toFixed(2) + ' km). Closest: ' + (closest.name || closest.id) + ' [' + closest.id + '], ' + closest.distanceKm.toFixed(2) + ' km. Their metadata status remains unresolved.'),
        button('Inspect nearer unresolved stations', () => {coopsFilter = 'unresolved'; stationSearch = ''; stationRelation = 'all'; stationPage = 0; selectedStationId = closest.id; sample = null; stationDownloadPlan = null; savedLabel = ''; activeSeries = 0; candidateDrawerOpen = true; renderPanel(); reveal(panel.querySelector('.sc-station-row[aria-pressed="true"]'));}, 'btn small', {id: 'sc-coops-nearer'})));
    }
    const check = discovery.coopsPreflight;
    const pending = (discovery.stations || []).filter(station => ['unchecked', 'unresolved'].includes(coopsStatus(station).state));
    if (pending.length>10) box.append(p('The next check covers up to 10 stations.','sc-status-line'));
    if (check && (check.running || !check.complete || pending.length)) box.append(p((check.running ? 'Checking station inventories · ' : check.cancelled ? 'Check cancelled · ' : 'Last check · ') + check.completed + ' / ' + check.total + ' checked.'+(pending.length?' '+pending.length+' awaiting checks or retry.':''),'sc-status-line'));
    if (pending.length) {const retry = button('Check next '+Math.min(10,pending.length)+(pending.length===1?' station (':' stations (')+pending.length+' awaiting checks or retry)', () => runCoopsRetry(pending.map(station => station.id)), 'btn small', {id: 'sc-coops-retry'}); retry.disabled = !!loading || dirty; box.append(retry);}
    return box;
  }
  function directorySummary(){
    return SiteShortlist.stationSummary(selectedId,stationHazard(),discovery,query);
  }
  function stationDateLabel(station){
    if(selectedId==='noaa_coops_water_level'){
      const {state,label}=coopsStatus(station);
      return {state,label};
    }
    const state=SiteShortlist.stationPeriod(selectedId,stationHazard(),station,query);
    const label={match:'Listed dates overlap',outside_period:'Outside your dates',product_not_listed:'Requested element not listed',unresolved:station.locationConflict?'Location needs review':'Record dates unresolved'}[state];
    return {state,label};
  }
  function listedPeriods(station){
    const entries=station.seriesMetadata||station.variables||station.coopsAvailability?.selectedPeriods||[];
    return entries.map(v=>[v.key||v.product||'',v.first||v.start?.slice(0,10)||'?', 'to',v.last||v.end?.slice(0,10)||'?'].filter(Boolean).join(' ')).join(' · ');
  }
  function ghcnStationLinks(){
    const input=node('input',{id:'sc-ghcn-id',type:'text',autocomplete:'off',spellcheck:'false','aria-describedby':'sc-ghcn-id-help'});
    const links=node('div',{class:'sc-detail-actions','aria-live':'polite'});
    input.addEventListener('input',()=>{
      const id=input.value.trim();
      links.replaceChildren();
      if(!id)return;
      if(!SiteGhcnArchive.stationIdPattern.test(id)){
        links.append(p('Enter the 11-character station ID exactly as NOAA lists it.'));
        return;
      }
      const period=SiteProviders.previewWindow('ghcn_daily',query,{id});
      links.append(link(SiteProviders.requestURL('ghcn_daily',{id},query),'Daily Summaries · '+id+' · '+period.start+' to '+period.end+' ↗'),
        link(SiteProviders.ghcnStationFileUrl(id),'Full NOAA station record (.dly) ↗'));
    });
    return node('div',{class:'sc-field'},node('label',{for:input.id},'Known GHCN-Daily station ID'),
      node('p',{id:'sc-ghcn-id-help',class:'sc-status-line'},'Enter an ID to open NOAA data directly. Verify the location separately. These links leave your station selection unchanged.'),
      input,links);
  }
  function renderProvider(body, product, screening) {
    const guidance = {
      ghcn_daily: 'Choose a station using element coverage, elevation and distance. Compare up to three stations by days with quantified values in the first 31 project days.',
      noaa_coops_water_level: 'Choose a water-level product and gauge. Compare elevations using the same vertical datum. These gauges measure total water level.',
      usgs_streamflow: 'Check the river and contributing catchment. The nearest gauge may drain a different basin.'
    }[selectedId];
    if (sample) {
      const drawer = node('details', {class: 'sc-candidate-drawer', ...(candidateDrawerOpen ? {open: ''} : {})},
        node('summary', {}, 'Change station' + (discovery?.stations?.length > 1 ? ' · ' + discovery.stations.length + ' candidates' : '')));
      drawer.addEventListener('toggle', () => {if (drawer.isConnected) candidateDrawerOpen = drawer.open;});
      body.append(drawer); body = drawer;
    }
    if (!sample && !discovery) body.append(p(guidance));

    if (selectedId === 'noaa_coops_water_level') {
      const productSelect = node('select', {id:'sc-coops-product',class:'sc-select'}, node('option',{value:'water_level'},'Six-minute water levels · events'),node('option',{value:'hourly_height'},'Verified hourly heights · historical periods'));
      productSelect.value = coopsProduct; productSelect.disabled = !!loading || dirty;
      productSelect.addEventListener('change', () => {
        if (loading || dirty) return;
        if(sample&&discovery)discovery.changedPreviewStationId=selectedStationId;
        coopsProduct = productSelect.value; sample = null; stationDownloadPlan = null; savedLabel = ''; networkError = ''; stationPage = 0; coopsFilter = 'matching';
        // The refreshed product has its own live status. Discard the prior datum assessment.
        announce.textContent = '';
        if (discovery) delete discovery.emptyPreview;
        if (discovery) discovery.stations = discovery.stations.map(station => {
          const updated = {...station,coopsProduct}; delete updated.coopsPreview;
          if (updated.coopsAvailability) updated.coopsAvailability = SiteProviders.assessCoopsStation(updated,query);
          return updated;
        });
        if(discovery){
          // A product change rechecks the chosen gauge. Never infer a different station or datum from the new ranking.
          const chosen=discovery.stations.find(s=>s.id===selectedStationId);
          if(chosen?coopsGroup(chosen)!=='matching':!coopsCounts().matching)coopsFilter='all';
          if(chosen)stationPage=Math.max(0,Math.floor(filteredStations().findIndex(s=>s.id===selectedStationId)/stationPageSize));
          recordStations(selectedId,discovery,evidenceScope());renderOverview();
        }
        renderPanel(); document.getElementById('sc-coops-product')?.focus({preventScroll:true});
        const notice=document.getElementById('sc-preview-needed');if(notice)reveal(notice);
      });
      body.append(node('div',{class:'sc-coops-product'},node('label',{for:'sc-coops-product'},'Water-level product'),productSelect,p('Hourly heights can miss short-lived peaks. NOAA also provides monthly and daily means.','sc-station-note'),p(coopsDateGuidance,'sc-station-note')));
    }
    const discoverButton = button(discovery ? 'Start a fresh station lookup' : 'Find station candidates', () => runDiscovery(false), 'btn primary small');
    discoverButton.disabled = !!loading || dirty || screening.status === 'excluded';
    body.append(discoverButton);
    if (screening.status === 'excluded') body.append(p('This query is outside the documented scope. Change the site or period before a station lookup.', 'sc-status-line'));
    body.append(p(query.mode === 'area' ? 'Search footprint: ' + query.areaName + '. Outside buffer: ' + query.bufferKm + ' km. Candidates inside the polygon and outside within the buffer are kept distinct.' : 'Station-search radius: ' + query.radiusKm + ' km from the point.', 'sc-status-line'));
    if (loading) body.append(node('div', {class: 'sc-loading', role: 'status'}, loading, button('Cancel', cancelUserRequest, 'btn small', {id: 'sc-cancel-provider'})));
    if (networkError) body.append(node('div', {class: 'sc-error', role: 'alert'}, networkError, discovery?.stations?.length ? ' Loaded candidates are retained.' : ' No candidates were accepted. Inspect the error before starting a fresh search.'));
    if (discovery) {
      const stations = discovery.stations || [];
      const coverage=directorySummary();
      const state = coverage.locationsOnly?'Locations only':coverage.emptyDirectory||coverage.partialDirectory?'Pages read · Coverage unresolved':
        discovery.savedExample ? 'Saved example · not a live search census' : discovery.complete ? 'Provider search complete' : discovery.cancelled ? 'Search cancelled · results incomplete' : discovery.continuation ? 'More provider pages available' : discovery.paginationComplete ? 'All result pages read; some locations remain unresolved' : 'Search incomplete';
      const stats = node('div', {class: 'sc-station-totals ' + (discovery.error ? 'failure' : coverage.complete && coverage.matching ? 'success' : 'warning')}, node('strong', {}, coverage.summary), badge(state, coverage.complete ? 'live' : 'unresolved'));
      body.append(stats);
      if (selectedId === 'noaa_coops_water_level' && stations.length) body.append(renderCoopsSummary());
      else if(stations.length){
        const single=stations.length===1&&selectedId==='usgs_streamflow'&&stations[0].seriesMetadata?.length===1?stations[0]:null;
        let note=coverage.locationsOnly?'Choose a station and check the observations for your dates. Rounded coordinates in the station file can change which locations fall near the search boundary.':
          'The date check uses listed '+coverage.scope+' periods. Individual observations can have gaps.';
        if(coverage.complete&&!coverage.matching&&!coverage.unresolved){
          if(single?.end&&single.end<query.start)note='USGS lists daily means through '+displayDates({start:single.end,end:single.end})+'. For '+displayDates(query)+', check the separate continuous flow record below.';
          else if(single?.start&&single.start>query.end)note='The listed daily mean series starts '+displayDates({start:single.start,end:single.start})+', after '+displayDates(query)+'.';
          else note='No listed '+coverage.scope+' period overlaps '+displayDates(query)+'. Check another period or product.';
        }
        body.append(p(note,'sc-status-line'));
      }
      if (Number.isFinite(discovery.searchedRecordsTotal)) body.append(p(discovery.searchedRecordsTotal + (discovery.searchedRecordsTotal===1?' provider metadata row read':' provider metadata rows read')+' before spatial filtering and deduplication.', 'sc-status-line'));
      if (!stations.length && !coverage.emptyDirectory && !coverage.partialDirectory && !coverage.locationsOnly) {
        const message = selectedId === 'noaa_coops_water_level'
          ? 'The current and historical NOAA water-level station lists have no mapped station in this search area. The date range applies when checking a station’s observations. Try a wider area or another tide-gauge network.'
          : (selectedId==='usgs_streamflow'?'The USGS daily mean discharge directory':'The NOAA daily weather directory')+' lists no station in this search area across the available dates. Try a wider search or check the provider’s station coordinates.';
        body.append(node('div', {class: 'sc-empty'}, node('strong', {}, coverage.complete ? 'No listed station in the search area' : 'No locations confirmed yet'), coverage.complete ? message : discovery.error ? 'The search failed. An empty list is not evidence of no stations.' : 'The search is incomplete. Continue when another page is available.'));
      }
      else if(stations.length)body.append(renderStationBrowser());
      const searchActions = node('div', {class: 'sc-detail-actions'});
      if (discovery.continuation) {const next = button(discovery.error || discovery.cancelled ? 'Retry / continue search' : 'Continue search', () => runDiscovery(true), 'btn primary small'); next.disabled = !!loading || dirty; searchActions.append(next);}
      const exportCandidates = button((stations.length===1?'Export station':'Export all '+stations.length+' stations')+' (JSON)', exportStations);
      const stationCSV = button('Download station list (CSV)',exportStationCSV);
      exportCandidates.disabled = stationCSV.disabled = dirty || !stations.length;
      if (stations.length) searchActions.append(stationCSV,exportCandidates); body.append(searchActions);
      if (discovery.notes && discovery.notes.length) body.append(node('details', {class: 'sc-disclosure'}, node('summary', {}, 'Station lookup scope'), node('ul', {}, discovery.notes.map(note => node('li', {}, note)))));
    }
    if (selectedId === 'ghcn_daily') {
      const groups=SiteProviders.nearbyLocationConflicts(query);
      const coverage=discovery?directorySummary():evidenceFor(selectedId)?.coverage;
      const recoverable=!discovery?.stations?.length&&!discovery?.continuation&&
        (coverage?.emptyDirectory||coverage?.partialDirectory||discovery?.error||networkError);
      if(!discovery&&coverage?.emptyDirectory)body.append(p(coverage.summary,'sc-callout'));
      if(recoverable){
        const lookup=button('Search NOAA station file (about 11 MB)',()=>runDiscovery(false,true),'btn small',{id:'sc-ghcn-locations'});
        lookup.disabled=discoverButton.disabled;
        body.append(node('div',{class:'sc-detail-actions'},lookup),p('Uses the same search area. This file gives station coordinates only. Check dates and elements separately.','sc-status-line'));
      }
      const recovery=node('details',{class:'sc-disclosure',...(groups.length || recoverable || discovery && discovery.stations.length<3 ? {open:''}:{})},node('summary',{},'Missing a station? Search by name or ID'),
        p('The NOAA directory search covers all dates. Coordinates can be wrong. Search by name or ID to check the station history.'),
        link('https://www.ncei.noaa.gov/access/search/data-search/daily-summaries','Search NOAA by station name or ID ↗'));
      if(!dirty&&screening.status!=='excluded')recovery.append(ghcnStationLinks());
      if(recoverable||coverage?.locationsOnly||coverage?.partialDirectory)recovery.append(p('Inventory years give approximate coverage only.'),
        link('https://www.ncei.noaa.gov/pub/data/ghcn/daily/','NOAA station files and element inventory ↗'));
      for (const group of groups) {
        recovery.append(p(group.name+': records nearly coincide after a coordinate sign flip. Nearby members are listed below. Check their history; neither location is assumed correct.','sc-callout'));
        for(const station of group.stations) recovery.append(p(station.id+' · '+station.lat+', '+station.lon+' · elevation '+station.elevationM+' m'),link(SiteProviders.requestURL('ghcn_daily',station,query),'View bounded observations for '+station.id+' ↗'));
      }
      body.append(recovery);
    }
  }
  function filteredStations() {
    const coops = selectedId === 'noaa_coops_water_level', rank = station => coopsStatus(station).state === 'match' ? 0 : coopsStatus(station).state === 'partial' ? 1 : coopsGroup(station) === 'unresolved' ? 2 : 3;
    const order=new Map();
    if(!coops)for(const s of discovery?.stations||[]){
      const state=stationDateLabel(s).state;
      order.set(s,state==='match'?0:state==='unresolved'?1:2);
    }
    return (discovery?.stations || []).filter(station => (!coops || coopsFilter === 'all' || coopsGroup(station) === coopsFilter) && (stationRelation === 'all' || station.relation === stationRelation) && (selectedId !== 'ghcn_daily' || stationNetwork === 'all' || SiteProviders.ghcnNetwork(station.id).networkLabel === stationNetwork) && (!stationSearch || [station.name, station.id, ...(station.variables || []).map(variable => variable.key)].join(' ').toLowerCase().includes(stationSearch.toLowerCase())))
      .sort((a,b) => (selectedId==='ghcn_daily' && stationSort==='distance'?(a.distanceKm??Infinity)-(b.distanceKm??Infinity):0) || (!coops && order.get(a)-order.get(b)) || (selectedId==='ghcn_daily' ? Number(!!a.locationConflict)-Number(!!b.locationConflict) ||
        Number(b.relation==='inside')-Number(a.relation==='inside') ||
        (b.checkedReporting?.[stationHazard()]?.count??-1)-(a.checkedReporting?.[stationHazard()]?.count??-1) ||
        (SiteShortlist.ghcnHint(b,stationHazard(),query)?.score??-1)-(SiteShortlist.ghcnHint(a,stationHazard(),query)?.score??-1) : 0) ||
        (coops ? rank(a) - rank(b) : Number(a.dailyRecordUndated===true)-Number(b.dailyRecordUndated===true)) || (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) || (a.name || a.id).localeCompare(b.name || b.id));
  }
  function applyStationFilter() {
    stationPage = 0;
    if (selectedStationId && !filteredStations().some(station => station.id === selectedStationId)) {
      stationChoiceRequired = true;
      if (!['discovery', 'coops-preflight'].includes(loadingKind)) cancelPending();
      selectedStationId = ''; sample = null; stationDownloadPlan = null; savedLabel = ''; activeSeries = 0;
      delete discovery.emptyPreview;
      networkError = discovery.error?.message || '';
    }
    renderPanel();
  }
  const projectAreas=new WeakMap();
  const areaFormat=new Intl.NumberFormat('en-US',{maximumSignificantDigits:5});
  const gaugeAreaNote='USGS drainage area is the basin total. Contributing area excludes land that normally drains internally. An area ratio alone cannot establish watershed overlap or scale discharge. Check upstream connections, regulation, diversions and station remarks.';
  function gaugeAreaFacts(station,{nativeOnly=false}={}){
    if(selectedId!=='usgs_streamflow')return [];
    const missing=SiteProviders.needsUSGSDetails(station)?'Not loaded yet':'Unavailable';
    function area(mi2){
      if(!Number.isFinite(mi2)||mi2<0)return missing;
      return areaFormat.format(mi2)+' mi²'+(nativeOnly?'':SiteKeptResults.metricArea(mi2));
    }
    const areas=[['Gauge drainage area (USGS)',area(station.drainageArea)]];
    if(query.mode==='area'){
      if(!projectAreas.has(query.geometry))projectAreas.set(query.geometry,SiteGeometry.areaKm2(query.geometry)/SiteKeptResults.km2PerMi2);
      const polygon=projectAreas.get(query.geometry),ratio=station.drainageArea/polygon;
      areas.push(['Project polygon area (unbuffered)',area(polygon)]);
      if(Number.isFinite(station.drainageArea)&&station.drainageArea>0&&polygon>0&&Number.isFinite(ratio)&&ratio>0){
        areas.push(['Gauge drainage area / unbuffered polygon area',ratio.toLocaleString('en-US',{maximumSignificantDigits:4})+'×']);
        if(nativeOnly)areas.push(['Area ratio limitation',gaugeAreaNote]);
      }
    }
    areas.push(['Contributing area (USGS)',area(station.contributingDrainageArea)]);
    if(typeof station.timeZone==='string'&&station.timeZone.trim())areas.push(['USGS station time zone',station.timeZone]);
    return areas;
  }
  function renderStationBrowser() {
    const stations = discovery.stations, coops = selectedId === 'noaa_coops_water_level';
    const filtered = filteredStations(), pages = Math.max(1, Math.ceil(filtered.length / stationPageSize)); stationPage = Math.min(stationPage, pages - 1);
    if (!stationChoiceRequired && (!selectedStationId || !stations.some(station => station.id === selectedStationId)) && !stationSearch && stationRelation === 'all' && stationNetwork === 'all') selectedStationId = filtered[0]?.id || '';
    const stationFind = node('input', {id: 'sc-station-search', type: 'search', class: 'sc-search', placeholder: 'Name, ID or record element (e.g. TMAX)…', value: stationSearch, 'aria-label': 'Search loaded candidate stations'});
    stationFind.addEventListener('input', () => {const position = stationFind.selectionStart; stationSearch = stationFind.value; applyStationFilter(); const restored = document.getElementById('sc-station-search'); restored?.focus({preventScroll: true}); restored?.setSelectionRange(position, position);});
    const relationSelect = node('select', {id: 'sc-station-relation', class: 'sc-select', 'aria-label': 'Candidate relationship'}, node('option', {value: 'all'}, 'All loaded candidates'), node('option', {value: 'inside'}, 'Inside / on boundary'), node('option', {value: 'nearby'}, 'Outside within buffer'));
    relationSelect.value = stationRelation; relationSelect.hidden = query.mode !== 'area';
    relationSelect.addEventListener('change', () => {stationRelation = relationSelect.value; applyStationFilter(); document.getElementById('sc-station-relation')?.focus({preventScroll: true});});
    let networkSelect = null,sortSelect=null;
    if (selectedId === 'ghcn_daily') {
      const names = [...new Set(stations.map(s => SiteProviders.ghcnNetwork(s.id)).filter(n=>n.networkCode!=='0').map(n=>n.networkLabel))].sort();
      networkSelect = node('select', {id:'sc-station-network',class:'sc-select','aria-label':'Filter GHCN stations by network ID'}, node('option',{value:'all'},'All station networks'), names.map(name => node('option',{value:name},name)));
      networkSelect.value = stationNetwork;
      sortSelect=node('select',{id:'sc-station-sort',class:'sc-select','aria-label':'Sort candidate stations'},node('option',{value:'relevance'},'Record relevance'),node('option',{value:'distance'},'Nearest first'));
      sortSelect.value=stationSort;
      sortSelect.addEventListener('change',()=>{stationSort=sortSelect.value;applyStationFilter();document.getElementById('sc-station-sort')?.focus({preventScroll:true});});
      networkSelect.addEventListener('change', () => {stationNetwork=networkSelect.value;applyStationFilter();document.getElementById('sc-station-network')?.focus({preventScroll:true});});
    }
    const rows = node('div', {role: 'group', class: 'sc-station-rows', 'aria-label': 'Loaded candidate station list'});
    const page = filtered.slice(stationPage * stationPageSize, (stationPage + 1) * stationPageSize);
    for (const station of page) {
      const relation = query.mode === 'area' ? station.relation === 'inside' ? 'Inside / on boundary' : 'Outside within buffer' : 'From project point';
      const distance = Number.isFinite(station.distanceKm) ? station.distanceKm.toFixed(2) + ' km' : 'Distance unavailable';
      rows.append(button('', () => chooseStation(station.id), 'sc-station-row', {'aria-pressed': String(station.id === selectedStationId), 'data-station': station.id}));
      for (const event of ['mouseenter','focus']) rows.lastChild.addEventListener(event, () => mapApi?.highlightStation?.(station.id));
      for (const event of ['mouseleave','blur']) rows.lastChild.addEventListener(event, () => mapApi?.highlightStation?.(''));
      const ghcn = selectedId === 'ghcn_daily';
      const network = ghcn ? stationNetworkBadge(station.id) : null;
      const inside = query.mode==='area' && station.relation==='inside';
      rows.lastChild.append(node('span', {}, node('strong', {}, station.name || station.id), node('small', {}, station.id, network), !ghcn && station.variables?.length ? node('small', {class: 'sc-station-elements'}, 'Record elements: ' + station.variables.map(variable => variable.key).join(' · ')) : null), node('span', {class: 'sc-station-distance',title:inside?'Station coordinates lie inside or on the project boundary.':query.mode==='area'?'Shortest distance to the project boundary.':'Distance from the project point to the provider’s station coordinates.'}, node('b', {}, inside?'Inside project':distance), query.mode === 'area' && !inside ? node('small', {}, relation) : null));
      const areaFacts=gaugeAreaFacts(station);
      if(areaFacts.length)rows.lastChild.firstElementChild.append(node('small',{class:'sc-station-context'},areaFacts.map(([label,value])=>label+' · '+value).join(' | ')));
      const siteType=station.siteType?({ST:'Stream',ST_CA:'Canal',LK:'Lake',ES:'Estuary'}[station.siteType]||station.siteType):'';
      const context=[siteType,station.dailyRecordUndated?'No dated daily record; values unconfirmed':'',station.adjustedRecord?'Adjusted/derived record':''].filter(Boolean).join(' · ');
      if(context)rows.lastChild.firstElementChild.append(node('small',{class:'sc-station-context'},context));
      if(selectedId==='ghcn_daily'){
        const checked=station.checkedReporting?.[stationHazard()],hint=SiteShortlist.ghcnHint(station,stationHazard(),query);
        if(checked) rows.lastChild.firstElementChild.append(node('small',{},(checked.count===null?'Reporting unresolved. Check the station preview.':checked.count+(checked.count===1?' day':' days')+' with quantified values')+' · '+checked.start+' to '+checked.end));
        else if(hint) rows.lastChild.firstElementChild.append(node('small',{},hint.key+' · '+hint.percent.toFixed(1)+'% across NOAA’s element record. Project days unchecked.'));
      }
      if (station.elevationNote) rows.lastChild.firstElementChild.append(node('small',{class:'sc-station-note'},'Elevation conflicts with local terrain · check station metadata'));
      if (station.locationConflict) rows.lastChild.firstElementChild.append(node('small',{class:'sc-station-note'},'Possible coordinate sign conflict · review location'));
      if (coops) {
        rows.lastChild.firstElementChild.append(node('span', {class: 'sc-coops-status ' + coopsGroup(station)}, coopsStatus(station).label));
        if (station.coopsPreview) rows.lastChild.firstElementChild.append(node('small', {class: 'sc-coops-preview-state'}, station.coopsPreview.state === 'retrieved' ? 'Live preview retrieved · ' + station.coopsPreview.datum : station.coopsPreview.state === 'no_data' ? 'No data in the attempted preview window' : 'Preview attempt failed'));
      }else{
        const period=stationDateLabel(station);
        rows.lastChild.firstElementChild.append(node('span',{class:'sc-coops-status '+(period.state==='match'?'matching':period.state==='unresolved'?'unresolved':'incompatible')},period.label));
      }
    }
    if (!filtered.length) rows.append(p(coops && !stationSearch && stationRelation === 'all' && coopsFilter === 'matching' ? 'No metadata matches are available in this group. Open Mismatches to inspect exclusions, or Unresolved / choose datum for checks that need review. All stations remain available.' : discovery.complete ? 'No loaded candidates match these filters. The provider search is complete.' : 'No loaded candidates match these filters. The provider search is incomplete.', 'sc-status-line'));
    else if (!selectedStationId) rows.append(p('Choose a station above to inspect its record and request observations.', 'sc-status-line'));
    const previous = button('← Previous', () => {stationPage--; renderPanel(); document.getElementById('sc-station-page-status')?.focus({preventScroll: true});}, 'btn small'); previous.disabled = stationPage === 0;
    const next = button('Next →', () => {stationPage++; renderPanel(); document.getElementById('sc-station-page-status')?.focus({preventScroll: true});}, 'btn small', {id: 'sc-station-next'}); next.disabled = stationPage >= pages - 1;
    const station = stations.find(item => item.id === selectedStationId);
    let details = null;
    if (station) {
    const checkedCoops = coops && !!station.coopsAvailability && coopsStatus(station).state !== 'unchecked';
    const preview = previewWindow(station),missingElements=preview.coverageStatus==='product_not_listed';
    const retrieveButton = button(missingElements?'No supported elements listed':preview.available === false ? 'No overlapping preview window' : 'Retrieve ' + preview.days + '-day preview', () => runRetrieval(false), 'btn primary small'); retrieveButton.disabled = !!loading || dirty || preview.available === false;
    const ghcn = selectedId === 'ghcn_daily';
    const metadataLimited = ghcn && preview.available !== false && (preview.start > preview.requestedStart || preview.end < preview.requestedEnd && preview.days < preview.maxDays);
    details = node('div', {class: 'sc-selected-station'}, node('span', {class: 'sc-label'}, 'Selected station'), node('strong', {}, station.name || station.id),
      node('dl', {class: 'sc-facts'}, fact('Location', siteLabel(station)), checkedCoops ? fact((coopsStatus(station).productLabel || 'Six-minute') + ' inventory (metadata)', (coopsStatus(station).selectedPeriods || coopsStatus(station).periods)?.length ? (coopsStatus(station).selectedPeriods || coopsStatus(station).periods).length + ' listed intervals; exact bounds below.' : 'No interval confirmed; see the metadata result below.') : fact('Station record (metadata)', station.start || station.end ? (station.start || 'Unknown start') + ' → ' + (station.end || 'Unknown end') : 'Not established by this lookup'),
        !coops?fact('Date check',stationDateLabel(station).label):null,
        station.seriesMetadata?.length>1?fact('Daily discharge periods',listedPeriods(station)):null,
        gaugeAreaFacts(station).map(([label,value])=>fact(label,value)),
        station.variables?.length ? fact('Record elements (metadata)', station.variables.map(variable => variable.key + ': ' + (variable.start || '?') + ' → ' + (variable.end || '?')).join('; ')) : null),
      station.note && !checkedCoops ? p(station.note, 'sc-station-note') : null,
      ghcn ? p('Selected period: ' + dateRange(query) + '.', 'sc-station-note') : null,
      ghcn ? link('https://www.ncei.noaa.gov/pub/data/ghcn/daily/readme.txt', 'Station numbering system · '+SiteProviders.ghcnNetwork(station.id).networkLabel+' ↗') : null,
      preview.available === false ? null : p('Preview · '+previewPeriod(preview)+(metadataLimited?' · limited by NOAA station dates':preview.shifted?' · starts at the first overlapping record':''),'sc-station-note'),
      ...(preview.notes || []).filter(note => !coops || note !== coopsStatus(station).message && !note.startsWith('Preview request:')).map(note => p(note, 'sc-station-note')));
    if (ghcn && Number.isFinite(station.elevationM)) details.append(p('NOAA inventory elevation · '+station.elevationM+' m','sc-station-note'));
    if(selectedId==='usgs_streamflow')details.append(node('p',{class:'sc-station-note'},
      gaugeAreaNote+' ',
      link('https://waterdata.usgs.gov/monitoring-location/'+encodeURIComponent(station.id)+'/','USGS station record')));
    if(ghcn&&preview.available!==false&&['outside_period','product_not_listed'].includes(stationDateLabel(station).state))
      details.append(p('Other weather elements may be available. A preview checks the station file and may contain only those other elements.','sc-callout'));
    if (station.locationConflict) details.append(p(station.locationConflict.message,'sc-callout'),link(station.locationConflict.source,'Location conflict source ↗'));
    if (coops) renderCoopsStationDetails(details, station, preview); else details.append(retrieveButton);
    if (station.elevationNote) details.append(p(station.elevationNote,'sc-callout'),link(station.elevationCheckUrl,'USGS terrain at the NOAA coordinates ↗'));
    const empty = discovery.emptyPreview;
    if (empty?.stationId === station.id) details.append(node('div', {class:'sc-callout', id:'sc-empty-preview', tabindex:'-1'},
      node('strong', {}, 'No observations returned for this preview'), p(empty.label + '. ' + empty.reason + ' Missing reports leave conditions unknown. Try another station or change the project dates and run Check site.', 'sc-station-note')));
    if (ghcn && !sample && preview.available !== false) details.append(node('details', {class:'sc-disclosure'}, node('summary', {}, 'How NOAA observations are checked'),
      p('Daily Summaries is checked first. When observations cannot be retrieved, the app checks NOAA station files and, when needed, the annual archive.'),
      node('div',{class:'sc-source-links'},link(SiteProviders.ghcnStationFileUrl(station.id), 'Open the full NOAA station file (.dly) ↗'),
        link(SiteGhcnArchive.stationUrl(station.id),'NOAA station archive (.csv.gz) ↗'))));
    if (!sample) renderStationDownload(details, station, preview);
    }
    const missingDetails = selectedId === 'usgs_streamflow' ? page.filter(SiteProviders.needsUSGSDetails) : [];
    const loadDetails = missingDetails.length ? button('Load names and catchment details for this page',()=>runStationDetails(missingDetails),'btn small',{id:'sc-station-details'}) : null;
    if (loadDetails) loadDetails.disabled=dirty||!!loading;
    const comparable=[];
    if(selectedId==='ghcn_daily'){
      const period=reportingPeriod();
      for(const s of filtered){
        if(SiteShortlist.stationPeriod(selectedId,stationHazard(),s,period)==='match')comparable.push(s);
        if(comparable.length===3)break;
      }
    }
    const compareReporting=comparable.length>1 ? button('Compare reporting at up to 3 stations',()=>checkGhcnReporting(comparable),'btn small',{disabled:loading||dirty?'':undefined}) : null;
    return node('div', {class: 'sc-station-box'}, node('div', {class: 'sc-station-filters'}, stationFind, relationSelect, networkSelect,sortSelect), compareReporting, rows, loadDetails,
      node('div', {class: 'sc-station-pager'}, node('span', {id: 'sc-station-page-status', tabindex: '-1'}, filtered.length + (stationSearch ? filtered.length === 1 ? ' match' : ' matches' : ' listed') + ' · display page ' + (stationPage + 1) + ' / ' + pages), node('span', {}, previous, next)),
      details);
  }
  function stationNetworkBadge(id) {
    const network=SiteProviders.ghcnNetwork(id);
    return network.networkCode==='0'?null:node('span',{class:'sc-station-network'},network.networkLabel);
  }
  function renderCoopsStationDetails(details, station, preview) {
    const availability = coopsStatus(station), datums = availability.availableDatums || [];
    details.append(node('p', {class: 'sc-coops-detail-status'}, node('span', {class: 'sc-coops-status ' + coopsGroup(station)}, availability.label), ' ', availability.message));
    if (availability.errors?.length) details.append(node('div', {class: 'sc-coops-messages'}, node('strong', {}, 'Metadata check messages'),
      node('ul', {}, availability.errors.map(error => node('li', {}, node('strong', {}, (error.source==='inventory'?'Station inventory':error.source==='datums'?'Datum information':'Metadata') + ': '), userError(error) || 'No diagnostic supplied.', error.recovered ? ' Recovered on retry.' : '')))));
    if (availability.alternativeProduct) details.append(link(availability.alternativeProduct.url, availability.alternativeProduct.label + ' listed for these dates · NOAA inventory ↗'));
    if (datums.length) {
      const select = node('select', {id: 'sc-coops-datum', class: 'sc-select', 'aria-describedby': 'sc-coops-datum-note'});
      if (!datums.some(datum => datum.code === availability.selectedDatum)) select.append(node('option', {value: '', disabled: ''}, 'Choose a supported datum'));
      datums.forEach(datum => select.append(node('option', {value: datum.code}, datum.code + (datum.code === availability.defaultDatum ? ' (default)' : '') + (datum.label && datum.label !== datum.code ? ' · ' + datum.label : ''))));
      select.value = availability.selectedDatum || ''; select.disabled = !!loading || dirty;
      select.addEventListener('change', () => {
        if (dirty || loading) return;
        try {
          const assessed = SiteProviders.assessCoopsStation(station, query, select.value);
          const updated = {...station, coopsAvailability: assessed};
          discovery.stations = discovery.stations.map(item => item.id === station.id ? updated : item);
          if(sample)discovery.changedPreviewStationId=station.id;
          sample = null; stationDownloadPlan = null; savedLabel = ''; networkError = ''; activeSeries = 0;
          delete discovery.emptyPreview;
          if (coopsGroup(updated) === 'matching' && coopsFilter !== 'all') coopsFilter = 'matching';
          recordStations(selectedId,discovery,evidenceScope());renderOverview();
          announce.textContent = 'Datum explicitly chosen: ' + select.value + '. ' + assessed.message;
          renderPanel(); document.getElementById('sc-coops-datum')?.focus({preventScroll: true});
          const notice=document.getElementById('sc-preview-needed');if(notice)reveal(notice);
        } catch (error) {networkError = userError(error); renderPanel();}
      });
      const chosen = datums.find(datum => datum.code === availability.selectedDatum);
      details.append(node('div', {class: 'sc-coops-datum'}, node('label', {for: 'sc-coops-datum'}, 'Requested vertical datum'), select,
        p((availability.selectionMode === 'explicit' ? 'Explicit choice. ' : availability.selectedDatum ? 'Checked default. ' : 'No automatic alternative is selected. ') + (chosen?.basis ? chosen.basis.replace(/[.!?]?$/,'. ') : '') + 'The provider returns values relative to the chosen datum. This tool performs no local datum conversion; suitability requires separate review.', 'sc-station-note')));
      details.lastChild.lastChild.id = 'sc-coops-datum-note';
      const epoch=SiteKeptResults.displayEpoch(String(availability.datumMetadata?.epoch ?? '').trim());
      details.append(p(epoch && !/^0000\s*[-–]\s*0000$/.test(epoch) ? 'NOAA datum-table epoch: '+epoch+'. Check historical epoch compatibility.' : 'NOAA datum-table epoch not published.', 'sc-station-note'));
    }
    const history = station.coopsPreview;
    if (history && !(history.state === 'no_data' && discovery.emptyPreview?.stationId === station.id)) details.append(p((history.state === 'retrieved' ? 'Live preview retrieved' : history.state === 'no_data' ? 'No numeric data returned for this attempted preview' : 'Preview attempt failed') + ': ' + previewPeriod(history.window) + '; datum ' + (history.datum || 'not established') + '. ' + (history.state === 'retrieved' ? 'Only this response is evidenced.' : 'This does not change the documented metadata result or establish absence over the whole project period.'), 'sc-coops-preview-note'));
    if ((availability.selectedPeriods || availability.periods)?.length) details.append(node('details', {class: 'sc-disclosure'}, node('summary', {}, (availability.productLabel || 'Six-minute') + ' inventory intervals'), node('ul', {}, (availability.selectedPeriods || availability.periods).map(period => node('li', {}, period.product + ': ' + (period.first || period.start) + ' → ' + (period.last || period.end))))));
    if (availability.listedProducts?.length) details.append(node('details', {class: 'sc-disclosure'}, node('summary', {}, 'Products listed by NOAA'), p(availability.listedProducts.map(value => typeof value === 'string' ? value : value.name || value.product || JSON.stringify(value)).join(' · '))));
    const actions = node('div', {class: 'sc-detail-actions'});
    if (canPreviewCoops(station) && preview.available !== false) {
      const retrieve = button('Retrieve water-level preview', () => runRetrieval(false), 'btn primary small', {id: 'sc-coops-retrieve'}); retrieve.disabled = !!loading || dirty; actions.append(retrieve);
    } else if (availability.state === 'unresolved' && availability.canTryPreview === true) {
      const attempt = previewWindow(station, true);
      details.append(p('Metadata are unresolved. An unverified attempt would request ' + previewPeriod(attempt) + ', using datum ' + (availability.tryDatum || 'not established') + ' without confirmed metadata support. It may return no data or an error. This does not change the metadata status.', 'sc-callout'));
      const attemptButton = button('Try unverified preview', () => runRetrieval(true), 'btn small', {id: 'sc-coops-unverified'}); attemptButton.disabled = !!loading || dirty || attempt.available === false; actions.append(attemptButton);
    }
    const retry = button(availability.state === 'unchecked' || availability.state === 'unresolved' ? 'Check / retry station metadata' : 'Recheck station metadata', () => runCoopsRetry([station.id]), 'btn small'); retry.disabled = !!loading || dirty; actions.append(retry);
    if (availability.inventoryUrl) actions.append(link(availability.inventoryUrl, 'NOAA station inventory ↗', 'btn small'));
    details.append(actions);
  }
  function pythonLauncher() {return {windows: 'py -3', unix: 'python3', path: 'python'}[accessPlatform] || 'python';}
  function platformSelect(id) {
    const select = node('select', {id, class: 'sc-select', 'aria-label': 'Python command for your computer'});
    for (const [value, label] of [['windows', 'Windows (py -3)'], ['unix', 'macOS / Linux (python3)'], ['path', 'Python on PATH (python)']]) select.append(node('option', {value}, label));
    select.value = accessPlatform; select.addEventListener('change', () => {accessPlatform = select.value; renderPanel(); document.getElementById(id)?.focus({preventScroll: true});});
    return select;
  }
  function stationDownloadCurrent(plan) {
    return stationDownloadPlan === plan && !dirty && !loading && plan.manifest?.productId === selectedId && plan.manifest?.station?.id === selectedStationId && !plan.errors?.length;
  }
  function stationDownloadCommands(plan) {
    const command = pythonLauncher() + ' ' + plan.script.name;
    return [{label: 'Check Python', text: pythonLauncher() + ' --version'},
      {label: 'Preview the complete plan without downloading', text: command},
      {label: 'Download the first scheduled request after reviewing the plan', text: command + ' --download --file 1 --confirm-transfer'},
      {label: 'Download every scheduled request after reviewing the plan', text: command + ' --download --confirm-transfer'}];
  }
  function renderStationDownload(details, station, preview) {
    if (selectedId === 'usgs_streamflow') {
      const routes = SiteProviders.usgsStationLinks(station.id,query);
      if (routes.length) details.append(node('details', {class:'sc-disclosure sc-usgs-routes',...(preview.available===false?{open:''}:{})}, node('summary', {}, 'Continuous flow, stage and annual peaks at USGS'),
        p((routes[0].projectDates?'Continuous records use the project dates in UTC. Annual peaks cover all years.':'These links browse all available dates.')+' Check each product separately. Continuous readings do not establish a published daily mean.', 'sc-station-note'),
        node('div', {class:'sc-source-links'}, routes.map(route=>link(route.url, route.label+' ↗')))));
    }
    if (!window.SiteStationDownload) return;
    const eligible = preview.available !== false && (selectedId !== 'noaa_coops_water_level' || canPreviewCoops(station));
    if (!eligible) return;
    const section = node('section', {class: 'sc-project-download', 'aria-label': 'Project-period station data'});
    const prepare = button('Get project-period data', () => {
      if (dirty || loading || station.id !== selectedStationId) return;
      try {stationDownloadPlan = SiteStationDownload.prepare(selectedId, station, query);}
      catch (error) {stationDownloadPlan = {errors: [userError(error) || 'The station request could not be prepared.']};}
      renderPanel(); reveal(document.getElementById('sc-project-download-title'));
    }, 'btn small', {id: 'sc-station-project-data'}); prepare.disabled = dirty || !!loading;
    if (sample && !stationDownloadPlan && details.querySelector('.sc-exports')) {
      details.querySelector('.sc-exports').append(prepare);
      if (sample.rawFormat === 'dly') details.querySelector('.sc-observation-source').append(p('Project-period CSV and script requests use Daily Summaries. The original station file can contain additional records.'));
      return;
    }
    if (stationDownloadPlan) section.append(node('h4', {id: 'sc-project-download-title', tabindex: '-1'}, selectedId==='usgs_streamflow'?'Project-period daily mean discharge':'Project-period data'));
    else section.append(prepare);
    if (sample?.rawFormat === 'dly' || sample?.previewCsv) section.append(p('The NOAA service link and Python script use Daily Summaries. Archive CSV rows retain native units and flags.', 'sc-station-note'));
    const plan = stationDownloadPlan;
    if (!plan || plan.manifest?.station?.id && plan.manifest.station.id !== station.id) {details.append(section); return;}
    if (plan.errors?.length) {section.append(node('div', {class: 'sc-error', role: 'alert'}, node('ul', {}, plan.errors.map(error => node('li', {}, error))))); details.append(section); return;}
    const manifest = plan.manifest, initialOnly = manifest.transferSummary?.totalPagesKnown === false;
    const blocked = !stationDownloadCurrent(plan), current = () => stationDownloadCurrent(plan);
    section.append(node('dl', {class: 'sc-facts'}, sample ? null : fact('Station', manifest.station.name + ' [' + manifest.station.id + ']'), fact('Project period', dateRange(manifest.query)),
      manifest.datum ? fact('Requested datum', manifest.datum) : null, fact(initialOnly ? 'Initial requests' : 'Scheduled requests', String(plan.requestCount)), fact('Estimated JSON size', plan.transferEstimate ? fileSize({sizeBytes:plan.transferEstimate.minBytes}) + '–' + fileSize({sizeBytes:plan.transferEstimate.maxBytes}) + ' (approximate)' : 'Unknown before retrieval')));
    if (initialOnly) section.append(p((plan.requests.length===1?'The JSON link opens the first page. ':'')+'The script retrieves subsequent pages.','sc-transfer-summary'));
    if (plan.transferEstimate) section.append(node('details', {class:'sc-disclosure'}, node('summary', {}, 'How this size is estimated'), p(plan.transferEstimate.basis, 'sc-station-note')));
    if (plan.unrequestedIntervals?.length) section.append(node('details', {class: 'sc-disclosure sc-unscheduled', open: ''}, node('summary', {}, plan.unrequestedIntervals.length + ' interval(s) not scheduled'),
      node('ul', {}, plan.unrequestedIntervals.map(interval => node('li', {}, previewPeriod(interval) + '. ' + interval.reason)))));
    const directUrl=plan.directUrl || (plan.requests.length===1?plan.requests[0].url:null);
    const archiveSample=sample?.previewCsv ? sample : null;
    const sameWindow=archiveSample && archiveSample.window.start===query.start && archiveSample.window.end===query.end;
    const archiveStamp=archiveSample?.requests.at(-1)?.lastModified;
    const fullStation=archiveSample?.rawFormat==='csv.gz' && Date.parse(archiveStamp)>=Date.parse(query.end);
    if (sameWindow || fullStation) {
      const saveRows=button('Download project-period archive CSV',async()=>{
        if (!current()) return;
        saveRows.disabled=true;
        try {
          const csv=sameWindow ? archiveSample.previewCsv : (await SiteGhcnArchive.stationCsv(archiveSample.rawBytes,station.id,query.start.replace(/-/g,''),query.end.replace(/-/g,''))).previewCsv;
          if (current()) download(csv,'text/csv',station.id+'_'+query.start+'_'+query.end+'_native.csv',true);
        } catch (error) {if (current()) section.append(p(userError(error),'sc-error'));} finally {saveRows.disabled=blocked;}
      },'btn primary small');
      saveRows.disabled=blocked; section.append(saveRows);
    }
    if (directUrl) {
      const label=plan.directUrl?(archiveSample?'NOAA Daily Summaries CSV ↗':'Open project-period CSV ↗'):initialOnly?'Open provider JSON (first page) ↗':'Open provider JSON ↗';
      const direct = link(directUrl,label,'btn primary small');
      direct.addEventListener('click', event => {if (!current()) event.preventDefault();});
      section.append(node('div',{class:'sc-full-period-link'},blocked ? button(label,()=>{},'btn small',{disabled:''}) : direct));
    }
    if (plan.script) {
      const commands = stationDownloadCommands(plan);
      const save = button('Download project-period Python script', () => {if (current()) download(plan.script.text, plan.script.mime, plan.script.name);}, 'btn primary small'); save.disabled = blocked;
      const instructions = ['Save the script and open a terminal in that folder. Use Python 3.10 or later.',
        'Preview the dates, then run a download command. Files and the transfer receipt are saved in ' + plan.folderName + '/.'];
      const shownCommands = commands.filter((_, index) => index !== 0 && (index !== 2 || plan.requestCount > 1 || initialOnly));
      const script = node('details', {class: 'sc-disclosure sc-station-script'}, node('summary', {}, plan.directUrl ? 'Optional: recoverable transfer with Python' : 'Download with the prepared Python script'),
        node('ol', {}, instructions.map(text => node('li', {}, text))), link('https://www.python.org/downloads/', 'Get Python ↗'), platformSelect('sc-station-python-platform'),
        save, ...shownCommands.map(command => commandBlock(command, blocked, current)),
        plan.requestCount > 1 ? p('Repeat --file to select several request numbers.', 'sc-access-output-note') : null);
      const steps = button('Save these download steps', () => {if (current()) download(['Project-period station data', manifest.station.name + ' [' + manifest.station.id + ']', dateRange(manifest.query), manifest.datum ? 'Datum: ' + manifest.datum : '',
        'Transfer size: unknown before retrieval', 'No JSON input file or code editing is required.', '', ...instructions, '', ...commands.map(command => command.label + '\n' + command.text), '', ...(plan.notes || [])].filter(Boolean).join('\n') + '\n', 'text/plain', plan.folderName + '_how_to_download.txt');}, 'btn small'); steps.disabled = blocked;
      script.append(steps); section.append(script);
    }
    if (plan.notes?.length) section.append(node('details', {class: 'sc-disclosure'}, node('summary', {}, 'Transfer scope and qualifications'), node('ul', {}, plan.notes.map(note => node('li', {}, note)))));
    const record = button('Save prepared transfer record', () => {if (current()) download(JSON.stringify(manifest, null, 2) + '\n', 'application/json', plan.folderName + '_request_manifest.json');}, 'btn small'); record.disabled = blocked;
    section.append(node('details', {class: 'sc-disclosure'}, node('summary', {}, 'Optional request record'), p('This documents the planned transfer. It is not downloaded data and is not required by the script.'), record));
    details.append(section);
  }
  async function runStationDetails(stations) {
    if (dirty || loading || !discovery || selectedId !== 'usgs_streamflow') return;
    cancelPending(); controller=new AbortController(); const token=generation;
    loading='Loading station names and catchment details…'; loadingKind='station-details'; networkError=''; renderPanel();
    try {
      const response=await SiteProviders.describeStations(selectedId,stations,{signal:controller.signal});
      if (token!==generation) return;
      const byStation=new Map(response.stations.map(station=>[station.id,station]));
      discovery.stations=discovery.stations.map(station=>byStation.get(station.id)||station);
      discovery.requests.push(...response.requests); discovery.notes.push(...response.notes);
      announce.textContent=response.notes.join(' ')||'Station details loaded for this page.';
    } catch(error) {if(token===generation)networkError=userError(error);}
    finally {if(token===generation){loading='';loadingKind='';controller=null;renderPanel();}}
  }
  function chooseStation(id, fromMap = false) {
    if (!discovery?.stations.some(station => station.id === id)) return;
    stationChoiceRequired = false;
    if (!['discovery', 'coops-preflight'].includes(loadingKind)) cancelPending();
    selectedStationId = id; sample = null; stationDownloadPlan = null; savedLabel = ''; activeSeries = 0;
    delete discovery.emptyPreview;
    networkError = discovery.error?.message || '';
    announce.textContent = networkError || 'Station selected. '+stationDateLabel(discovery.stations.find(s=>s.id===id)).label+'.';
    if (fromMap) {stationSearch = ''; stationRelation = 'all'; stationNetwork = 'all'; if (selectedId === 'noaa_coops_water_level') coopsFilter = 'all'; stationPage = Math.max(0, Math.floor(filteredStations().findIndex(station => station.id === id) / stationPageSize));}
    renderPanel();
    const selected = panel.querySelector('.sc-station-row[aria-pressed="true"]');
    if (fromMap) reveal(selected); else selected?.focus({preventScroll: true});
  }
  function mergeDiscovery(response) {
    const previous = discovery || {stations: [], requests: [], notes: []};
    const {otherStations=[],...batch}=response;
    const updates = (response.stations || []).concat(otherStations);
    // A resumed directory must classify duplicate IDs and periods exactly
    // like an uninterrupted search, including entries from the other list.
    const stations = SiteProviders.mergeStations([...previous.stations, ...updates]);
    discovery = {...previous, ...batch, stations, candidateCount:stations.length, requests: [...(previous.requests || []), ...(response.requests || [])], notes: response.notes || [],
      batchHistory: [...(previous.batchHistory || []), {candidateCount: updates.length, notes: response.notes || [], complete: response.complete === true, cancelled: response.cancelled === true, error: response.error || null, requests: response.requests || [],
        ...(selectedId==='ghcn_daily'?{directorySource:response.directorySource||'ghcn-search',emptyTilesTotal:response.emptyTilesTotal,searchTilesTotal:response.searchTilesTotal,searchedRecordsTotal:response.searchedRecordsTotal}:{})}],
      complete: response.complete === true, paginationComplete: response.paginationComplete ?? response.complete === true,
      error: response.error || null, cancelled: response.cancelled === true, continuation: response.continuation || null,
      searchedRecordsTotal: response.searchedRecordsTotal ?? (response.searchedRecords==null?previous.searchedRecordsTotal:(previous.searchedRecordsTotal||0)+response.searchedRecords), savedExample: false};
    if (!stationChoiceRequired && !selectedStationId && discovery.stations.length && selectedId !== 'noaa_coops_water_level' && !stationSearch && stationRelation === 'all' && stationNetwork === 'all') selectedStationId = filteredStations()[0]?.id||'';
  }
  function cancelUserRequest() {
    if (['discovery', 'coops-preflight'].includes(loadingKind) && controller) {controller.abort(); loading = loadingKind === 'coops-preflight' ? 'Stopping metadata checks and retaining completed results…' : 'Stopping search and retaining accepted pages…'; renderPanel();}
    else {cancelPending(); renderPanel();}
  }
  async function checkCoopsCandidates(stations, token, signal, forceRefresh = false) {
    if (!stations.length || token !== generation) return;
    stations=[...stations].sort((a,b)=>Number(coopsStatus(b).state==='unchecked')-Number(coopsStatus(a).state==='unchecked')).slice(0,10);
    stationDownloadPlan = null;
    loadingKind = 'coops-preflight'; loading = 'Checking water-level products, dates and datums: 0 / ' + stations.length + '…';
    discovery.coopsPreflight = {completed: 0, total: stations.length, complete: false, cancelled: false, running: true, query: {...query}};
    renderPanel();
    const update = result => {
      if (token !== generation || !discovery) return;
      const checked = new Map((result.stations || []).map(station => [station.id, station]));
      discovery.stations = discovery.stations.map(station => checked.has(station.id) ? {...station, ...checked.get(station.id)} : station);
      discovery.coopsPreflight = {completed: result.completed, total: result.total, complete: result.complete === true, cancelled: result.cancelled === true,
        running: result.complete !== true && result.cancelled !== true, rateLimited: result.rateLimited === true, error: result.error || null, query: {...query}};
      loading = 'Checking water-level products, dates and datums: ' + result.completed + ' / ' + result.total + '…';
      const focused = document.activeElement?.id; renderPanel(); if (focused) document.getElementById(focused)?.focus({preventScroll: true});
    };
    try {
      if (!SiteProviders.checkCoopsStations) throw new Error('The CO-OPS inventory-check adapter is unavailable in this build.');
      const result = await SiteProviders.checkCoopsStations(stations, query, {signal, onProgress: update, forceRefresh});
      if (token !== generation) return;
      update(result); discovery.coopsPreflight.running = false;
      if (result.error) networkError = result.error.message || 'Station metadata checks stopped before all candidates were attempted.';
      const counts = coopsCounts();
      if(!counts.matching&&coopsFilter==='matching')coopsFilter='all';
      announce.textContent = networkError||directorySummary().summary;
    } catch (error) {
      if (token !== generation) return;
      networkError = error.name === 'AbortError' ? 'Station metadata checks cancelled. Completed checks are retained.' : 'Station metadata check failed: ' + (userError(error) || 'provider unavailable');
      discovery.coopsPreflight = {...discovery.coopsPreflight, complete: false, running: false, cancelled: error.name === 'AbortError', error: {message: networkError, code: error.code || error.name || 'METADATA'}};
      announce.textContent = networkError;
    }
  }
  async function runCoopsRetry(ids) {
    if (selectedId !== 'noaa_coops_water_level' || dirty || loading || !discovery) return;
    const stations = discovery.stations.filter(station => ids.includes(station.id));
    cancelPending(); networkError = ''; controller = new AbortController(); const token = generation;
    try {await checkCoopsCandidates(stations, token, controller.signal, true);
      if(token===generation){recordStations(selectedId,discovery,evidenceScope());renderOverview();}}
    finally {if (token === generation) {loading = ''; loadingKind = ''; controller = null; renderPanel();}}
  }
  async function runDiscovery(resume = false, stationFile = false) {
    const scope=evidenceScope();
    if (dirty || loading) return;
    if(stationFile&&(resume||selectedId!=='ghcn_daily'||discovery?.stations?.length||discovery?.continuation))return;
    const cursor = resume ? discovery?.continuation : null;
    if (resume && !cursor) return;
    if (!resume&&!stationFile) clearProviderState(); else {cancelPending(); networkError = '';}
    explicitSelection=true;
    savedLabel = ''; controller = new AbortController(); const token = generation;
    loading = stationFile?'Checking NOAA station file…':resume ? 'Continuing provider pages…' : 'Looking up station candidates…'; loadingKind = 'discovery'; renderPanel();
    try {
      let nextCursor = cursor;
      do {
        const response = stationFile?await SiteProviders.discoverGhcnLocations(query,{signal:controller.signal}):
          await window.SiteProviders.discover(selectedId, query, {signal: controller.signal, cursor: nextCursor});
        if (token !== generation) return;
        if(stationFile){
          // Keep the original request trail separate from the counts for the station file.
          const earlier=evidenceFor(selectedId);
          const prior=discovery?.requests|| (earlier?.coverage?.emptyDirectory&&earlier.source?[{url:earlier.source,retrievedAt:earlier.checkedAt}]:[]);
          discovery={stations:[],requests:prior,batchHistory:discovery?.batchHistory||[]};
        }
        if (selectedId === 'noaa_coops_water_level') response.stations = response.stations.map(station => ({...station,coopsProduct}));
        mergeDiscovery(response); networkError = response.error?.message || '';
        nextCursor = selectedId === 'noaa_coops_water_level' && !response.error && !response.cancelled && !controller.signal.aborted ? response.continuation : null;
        if (nextCursor) {loading = 'Finding all station candidates: ' + discovery.stations.length + ' loaded…'; renderPanel();}
      } while (nextCursor);
      if (selectedId === 'noaa_coops_water_level' && discovery.stations.length && !controller.signal.aborted) await checkCoopsCandidates(discovery.stations, token, controller.signal);
      if (token !== generation) return;
      recordStations(selectedId,discovery,scope);renderOverview();
      announce.textContent = networkError || directorySummary().summary;
    } catch (error) {
      if (token !== generation) return;
      networkError = error.name === 'AbortError' ? 'Station search cancelled.' : (stationFile?'NOAA station file lookup failed. ':'')+(userError(error) || 'Station lookup failed.');
      if(stationFile){announce.textContent=networkError;return;}
      discovery = {...(discovery || {stations: [], requests: [], notes: []}), complete: false, truncated: true, cancelled: error.name === 'AbortError', error: {message: networkError, code: error.code || error.name || 'LOOKUP'}};
      recordStations(selectedId,discovery,scope);renderOverview();
      announce.textContent = networkError;
    } finally { if (token === generation) {loading = ''; loadingKind = ''; controller = null; renderPanel();} }
  }
  function reportingPeriod(){
    return {...query,end:new Date(Math.min(Date.parse(query.end),Date.parse(query.start)+30*86400000)).toISOString().slice(0,10)};
  }
  async function checkGhcnReporting(stations) {
    if(dirty||loading||selectedId!=='ghcn_daily')return;
    const hazard=stationHazard(),preferredElements=SiteShortlist.elements(hazard),period=reportingPeriod(),{start,end}=period;
    cancelPending();controller=new AbortController();const token=generation, signal=controller.signal;
    loadingKind='retrieval';loading='Checking reporting for '+start+' to '+end+'…';networkError='';renderPanel();
    let unresolved=0;
    try {
      for(const station of stations) {
        let response,failure;
        try {
          response=await SiteProviders.retrieve('ghcn_daily',station,period,{signal,preferredElements});
        } catch(error) {
          failure=error.code||'UNAVAILABLE';
        }
        if(token!==generation||signal.aborted)return;
        // A trace or a flagged value can legitimately give zero quantified days.
        // An empty response, or only unrelated variables, establishes no count.
        const reported=response?.series.some(s=>(!preferredElements||preferredElements.includes(s.key))&&hasPreviewValues(s));
        const count=reported?(SiteShortlist.previewEvidence('ghcn_daily',hazard,response)?.observationDays?.length??0):null;
        const window=response?.window||SiteProviders.previewWindow('ghcn_daily',period,station,{preferredElements});
        const request=response?.requests?.at(-1);
        if(count===null)unresolved++;
        (station.checkedReporting||={})[hazard]={start:window.start,end:window.end,count,
          ...(count===null?{reason:failure||'NO_SCOPED_REPORTS'}:{}),
          ...(request?{url:request.url,checkedAt:request.retrievedAt}:{})};
      }
      announce.textContent='Station reporting comparison finished. '+(unresolved?'Some counts remain unresolved. ':'')+'Choose a station to inspect its values.';
    } finally {if(token===generation){loading='';loadingKind='';controller=null;renderPanel();}}
  }
  async function runRetrieval(allowUnverified = false) {
    const scope=evidenceScope();
    if (dirty || loading || !discovery) return;
    const station = discovery.stations.find(s => s.id === selectedStationId);
    if (!station) return;
    const coops = selectedId === 'noaa_coops_water_level';
    allowUnverified = allowUnverified === true;
    if (coops && !canPreviewCoops(station) && !(allowUnverified && coopsStatus(station).state === 'unresolved' && coopsStatus(station).canTryPreview === true)) return;
    const attemptedWindow = previewWindow(station, allowUnverified);
    if (attemptedWindow.available === false) return;
    cancelPending(); sample = null; savedLabel = ''; networkError = ''; activeSeries = 0;
    delete discovery.emptyPreview;
    controller = new AbortController(); const token = generation;
    loading = 'Retrieving a bounded sample from the provider…'; loadingKind = 'retrieval'; renderPanel();
    try {
      const progress = text => {if (token===generation) {loading=text; renderPanel();}};
      const response = await window.SiteProviders.retrieve(selectedId, station, query, {signal: controller.signal, allowUnverified, preferredElements:scopedPreviewKeys(), checkStationFile: true,
        onStationFile: () => progress('Checking NOAA’s original station file…'),
        onOpenArchive: () => progress('Checking the NOAA Open Data station archive…'),
        onAnnualArchive: () => progress('Checking the dates in NOAA’s annual archive…')});
      if (token !== generation) return;
      sample = response; candidateDrawerOpen = false; activeSeries = preferredSeries(response.series);
      delete discovery.changedPreviewStationId;
      recordPreview(selectedId,response,scope);
      if (scopedPreviewKeys() && (scope.hazard!==hazardFilter || scope.measurement!==measurementId)) recordPreview(selectedId,response,evidenceScope());
      renderOverview();
      if (coops && allowUnverified) sample.coopsMetadataUnverified = true;
      discovery.stations = discovery.stations.map(candidate => candidate.id === response.station.id ? {...candidate, ...response.station,
        ...(coops ? {coopsPreview: {state: 'retrieved', window: response.window, datum: response.provenance?.datumCode || coopsStatus(station).selectedDatum || coopsStatus(station).tryDatum || coopsStatus(station).defaultDatum,
          checkedAt: new Date().toISOString(), metadataUnverified: allowUnverified, numericValues: response.observationCount ?? null}} : {})} : candidate);
      announce.textContent = 'Provider response retrieved. Review the sample window, units and flags.';
    } catch (error) {
      if (token !== generation) return;
      const datum = coops ? coopsStatus(station).selectedDatum || coopsStatus(station).tryDatum || coopsStatus(station).defaultDatum : null;
      const label = station.id + ' · ' + (attemptedWindow.startTime || attemptedWindow.start) + ' → ' + (attemptedWindow.endTime || attemptedWindow.end) + (datum ? ' · datum ' + datum : '');
      const reason = userError(error) || 'Sample retrieval failed.';
      if (error.code === 'NO_DATA') {
        discovery.emptyPreview = {stationId:station.id, label, window:attemptedWindow, datum, requests:error.requests || [], reason: selectedId === 'ghcn_daily' ? reason : 'The provider returned no numeric values for the requested series.'};
        rememberEvidence(selectedId,scope,{level:1,label:'No observations at checked station',detail:label+'. Other stations may report.'},error.requests);
        renderOverview();
        announce.textContent = label + '. ' + discovery.emptyPreview.reason;
      } else {networkError = label + '. ' + reason; announce.textContent = networkError;}
      if (coops) discovery.stations = discovery.stations.map(candidate => candidate.id === station.id ? {...candidate, coopsPreview: {state: error.code === 'NO_DATA' ? 'no_data' : 'failed',
        window: attemptedWindow, datum: coopsStatus(station).selectedDatum || coopsStatus(station).tryDatum || coopsStatus(station).defaultDatum, checkedAt: new Date().toISOString(), metadataUnverified: allowUnverified,
        reason, code: error.code || error.name || 'PREVIEW'}} : candidate);
    } finally { if (token === generation) {loading = ''; loadingKind = ''; controller = null; renderPanel(); if (sample) reveal(document.getElementById('sc-sample-heading')); else if (discovery.emptyPreview) reveal(document.getElementById('sc-empty-preview'));} }
  }
  function loadExample(example) {
    cancelAvailability();checkOnHazardChoice=false;
    measurementId='';
    selectedId = example.productId; explicitSelection=true; includeProduct(selectedId); clearFilters(); setQuery(example.query);
    sample = example.result; savedLabel = example.label; candidateDrawerOpen = false;
    recordPreview(selectedId,sample,evidenceScope(),true);
    if (selectedId === 'noaa_coops_water_level') {
      coopsFilter = 'all';
      coopsProduct = sample.window.product || sample.series[0].key;
    }
    selectedStationId = example.station.id;
    discovery = {stations: [{...example.station, ...window.SiteGeometry.classify(query, example.station)}], requests: example.discovery?.requests || [], notes: ['Saved example station only. This is not a census for the current radius; start a live lookup to discover candidate records.'], complete: false, paginationComplete: false, continuation: null, savedExample: true};
    activeSeries = preferredSeries(sample.series); renderList(); renderPanel();renderOverview();
    reveal(document.getElementById('sc-sample-heading'));
    announce.textContent = 'Loaded saved real-data example ' + example.label + '. No live request was made.';
  }
  function renderSample(body, product) {
    const box = node('section', {class: 'sc-sample', 'aria-label': 'Retrieved data preview'});
    const requests = sample.requests || [];
    const retrieval = requests.length ? requests[requests.length - 1].retrievedAt : (sample.provenance && sample.provenance.retrievedAt);
    box.append(node('div', {class: 'sc-sample-heading'}, node('h3', {id: 'sc-sample-heading', tabindex: '-1'}, selectedId==='usgs_streamflow'?'Daily mean discharge preview':'Observation preview'), badge(savedLabel ? 'Saved real-data example' : 'Live provider response', savedLabel ? 'saved' : 'live')),
      node('div', {class: 'sc-observation-site'}, node('strong', {}, sample.station.name), ' · ' + sample.station.id, selectedId === 'ghcn_daily' ? stationNetworkBadge(sample.station.id) : null),
      p('Preview ' + previewPeriod(sample.window) + (sample.window.start !== query.start || sample.window.end !== query.end ? ' · Project ' + dateRange(query) : ''), 'sc-sample-stamp'));
    if (selectedId === 'noaa_coops_water_level') box.append(p('Vertical datum · ' + (sample.provenance?.datum || sample.provenance?.datumCode || 'unconfirmed') + ' · UTC', 'sc-sample-stamp'));
    if (sample.coopsMetadataUnverified) box.append(p('Station inventory or datum metadata are unverified for these values.', 'sc-callout'));
    if (sample.station.elevationNote) box.append(node('p',{class:'sc-callout'},sample.station.elevationNote,' ',link(sample.station.elevationCheckUrl,'USGS terrain check ↗')));
    if (sample.rawFormat === 'dly') box.append(p('Source · NOAA’s original station file.', 'sc-callout'));
    const series = sample.series || [];
    if (activeSeries >= series.length) activeSeries = 0;
    const counts = previewCounts(), missing = missingPreviewMessage(counts);
    if (missing) box.append(node('div',{class:'sc-callout'},p(missing),button('Choose another station',()=>{
      const drawer=panel.querySelector('.sc-candidate-drawer');
      if (drawer) {drawer.open=true;reveal(drawer.querySelector('summary'));}
    },'btn small')));
    if (series.length) {
      const tabs = node('div', {role: 'group', class: 'sc-series-tabs', 'aria-label': 'Preview variable'});
      series.forEach((s, i) => {
        const duplicate = series.filter(other => other.label === s.label).length > 1;
        const label = s.label + (duplicate ? ' · series ' + (i + 1) : '');
        const tab = button(label, () => {activeSeries = i; renderPanel(); panel.querySelector('.sc-series-tab[aria-pressed="true"]')?.focus({preventScroll: true});}, 'sc-series-tab', {'aria-pressed': String(i === activeSeries), title: s.key + ' · ' + displayUnit(s.unit)});
        if (selectedId === 'ghcn_daily') {
          const {numeric, expected, multiDay} = SiteObservationChart.model(s, sample.window, selectedId);
          const reports = expected === null ? 'Daily values returned · ' + numeric.length : numeric.length + ' of ' + expected + (expected === 1 ? ' day' : ' days') + ' reported';
          const totals = multiDay.length ? ' · ' + multiDay.length + ' multi-day total' + (multiDay.length === 1 ? '' : 's') : '';
          const coverage = node('small', {id: 'sc-variable-coverage-' + i}, reports + totals);
          tab.setAttribute('aria-describedby', coverage.id);
          tabs.append(node('div',{class:'sc-series-choice'},tab,coverage));
        } else {
          tabs.append(tab);
        }
      });
      box.append(tabs);
    }
    if (series[activeSeries]) {
      if (series.filter(other => other.label === series[activeSeries].label).length > 1) box.append(p('Separate provider series: ' + series[activeSeries].key + '. Series are not merged.', 'sc-sample-stamp'));
      box.append(renderChart(series[activeSeries]));
      const points = series[activeSeries].points || [];
      const table = node('table', {class: 'sc-data-table'}, node('thead', {}, node('tr', {}, node('th', {scope: 'col'}, 'Provider time'), node('th', {scope: 'col'}, 'Value (' + displayUnit(series[activeSeries].unit) + ')'), node('th', {scope: 'col'}, 'Provider flags'))));
      const tbody = node('tbody');
      for (const point of points) tbody.append(node('tr', {}, node('td', {}, point.time), node('td', {}, SiteObservationChart.ambiguousRain(series[activeSeries].key,point) ? '0 reported (amount indeterminate, H)' : point.flags?.measurementFlag==='T' ? 'Trace (provider value '+point.value+')' : Number.isFinite(point.value) ? String(point.value) : point.multiDay ? 'Daily value unavailable. '+point.multiDay.element+' '+SiteObservationChart.multiDayAmount(point.multiDay,point.multiDay.value+' '+displayUnit(series[activeSeries].unit))+' over '+(point.multiDay.days||'unknown')+' days' : 'Missing'), node('td', {}, point.multiDay ? multiDayFlagText(point) : flagText(point.flags,series[activeSeries].key))));
      table.append(tbody);
      const flagNote = {
        ghcn_daily: 'Source flags are distinct from quality flags. A nonblank quality flag indicates a failed provider quality check; the value remains visible. Daily dates follow provider observation-day conventions, not a guaranteed UTC day.',
        noaa_coops_water_level: (series[activeSeries].key==='hourly_height'
          ? 'Hourly heights carry two data flags in order. A 1 in the first position means NOAA inferred the height. A 1 in the second means it exceeded an expected height limit.'
          : 'For six-minute water levels, NOAA uses v for verified and p for preliminary. Data flags and sigma remain attached.') +
          ' Times are UTC. Heights are in metres relative to the recorded datum (' + (sample.provenance?.datumCode || sample.window?.datum || sample.provenance?.datum || 'unconfirmed') + ').',
        usgs_streamflow: 'USGS records approval separately from qualifiers. An approved daily mean can be estimated, revised, or both.'
      }[selectedId];
      const references = sample.provenance && Array.isArray(sample.provenance.documentation) ? sample.provenance.documentation : [product.documentation_url];
      box.append(node('details', {class: 'sc-disclosure'}, node('summary', {}, 'Inspect ' + points.length + ' returned ' + (points.length === 1 ? 'row' : 'rows') + ' and flags'),
        p(flagNote || 'Provider flags are retained; a non-empty flag is not automatically a quality failure. Read the provider definitions before filtering.', ''), node('div', {class: 'sc-table-wrap'}, table), node('div', {class: 'sc-source-links'}, references.map((url, i) => link(url, 'Provider reference ' + (i + 1) + ' ↗')))));
    } else if (!missing) box.append(p('The response contains no previewable series. Inspect the original provider response and its source details.', 'sc-callout'));
    const source = node('details', {class: 'sc-disclosure sc-observation-source'}, node('summary', {}, 'Source and request details'),
      p((savedLabel ? savedLabel + ' · ' : '') + 'Retrieved ' + (retrieval ? displayTimestamp(retrieval) : 'at an unrecorded time') + '.'));
    const workflow = stationWorkflowStatus(counts);
    if (workflow) source.append(node('p', {class: 'sc-workflow-status'}, workflow.title + '. ' + workflow.detail));
    if (sample.notes?.length) source.append(node('ul', {}, sample.notes.map(note => node('li', {}, note))));
    const links = node('div', {class: 'sc-source-links'});
    if (sample.provenance?.sourceFiles?.length) {
      const files = sample.provenance.sourceFiles;
      for (const url of files) {
        const element = url.match(/ELEMENT=([A-Z0-9]+)\//)?.[1];
        links.append(link(url,element?'NOAA '+element+' file '+url.split('_').pop().split('.')[0]+' ↗':'NOAA station archive (.csv.gz) ↗','sc-request-link'));
      }
    } else if (requests.length) links.append(link(requests[requests.length - 1].url, 'Open the exact provider request ↗', 'sc-request-link'));
    if (selectedId === 'ghcn_daily' && sample.rawFormat !== 'dly') links.append(link(SiteProviders.ghcnStationFileUrl(sample.station.id), 'Compare the full NOAA station file (.dly) ↗', 'sc-request-link'));
    source.append(links, button('Download sources and request details', exportProvenance, 'btn small'));
    const exports = node('div', {class:'sc-exports'});
    if (sample.previewCsv) {
      const nativeName=sample.station.id+'_'+sample.window.start+'_'+sample.window.end+'_native.csv';
      exports.append(button('Download preview rows (CSV)',()=>download(sample.previewCsv,'text/csv',nativeName,true),'btn primary small'));
      source.append(p('The archive CSV uses NOAA native units: PRCP, MDPR, TMAX and TMIN are in tenths. Snowfall is in mm and durations are in days. Charts show mm and °C.'));
      if (sample.rawFormat==='csv.gz') source.append(button('Download full NOAA station archive (.csv.gz)',()=>download(sample.rawBytes,sample.rawMime,sample.station.id+'.csv.gz',true),'btn small'));
    } else {
      exports.append(button(sample.rawFormat === 'dly' ? 'Download full NOAA station file (.dly)' : 'Download original ' + sample.rawFormat.toUpperCase(), downloadOriginalPreview, 'btn primary small'));
    }
    box.append(source,exports);
    body.append(box);
  }
  const displayUnit = unit => unit === 'ft^3/s' ? 'ft³/s' : unit;
  function multiDayFlagText(point){
    const total=point.multiDay,duration=total.element==='MDPR'?'DAPR':'DASF';
    const decode=attributes=>{const parts=typeof attributes==='string'?attributes.split(','):[];return {measurementFlag:parts[0],qualityFlag:parts[1],sourceFlag:parts[2],observationTime:parts[3]};};
    return 'Daily value flags: '+flagText(point.flags,total.element==='MDPR'?'PRCP':'SNOW')+' | '+total.element+' total flags: '+flagText(decode(total.attributes),total.element)+' | '+duration+' duration flags: '+flagText(decode(total.daysAttributes),duration);
  }
  function waterFlagText(raw,quality,product){
    const decoded=SiteObservationChart.waterFlags(product,{dataFlags:raw,quality});
    if(!decoded)return raw;
    const {first,limits,preliminary,inferred}=decoded;
    const names=product==='hourly_height'?['expected height']:['flat','rate of change','expected height'];
    const notes=[];
    if(preliminary)notes.push(first+' one-second sample'+(first==='1'?'':'s')+' outside the 3-sigma band');
    else if(inferred)notes.push('inferred water level');
    limits.forEach((v,i)=>{if(v==='1')notes.push(names[i]+' limit exceeded');});
    return raw+' ('+(notes.join(', ')||'no flags set')+')';
  }
  function flagText(flags,element) {
    if (flags===undefined || flags===null || flags==='') return 'No flag supplied';
    if (typeof flags!=='object') return String(flags);
    const labels={measurementFlag:'Measurement flag',qualityFlag:'QC flag',sourceFlag:'Source flag',observationTime:'Observation time',quality:'Status',dataFlags:'Data flags',sigma:'Sigma',approvalStatus:'Status',qualifier:'Qualifier',lastModified:'Last modified',timeSeriesId:'Series ID',missingSentinel:'Missing-value code'};
    return Object.entries(flags).filter(([key,value])=>key!=='attributes'&&value!==null&&value!==undefined&&value!=='').map(([key,value])=>{
      if(key==='quality')value=({v:'Verified',p:'Preliminary'}[value]||value);
      if(key==='dataFlags')value=waterFlagText(value,flags.quality,element);
      if(key==='qualifier')value=(Array.isArray(value)?value:[value]).map(q=>({ESTIMATED:'Estimated',REVISED:'Revised'}[q]||q)).join(', ');
      if(key==='sourceFlag'&&SiteObservationChart.cf6Source(value))value+=' (preliminary NWS CF6 source)';
      if(key==='qualityFlag') {const meaning={D:'failed duplicate check',G:'failed gap check',I:'failed internal consistency check',K:'failed streak/frequent-value check',L:'failed multiday-period length check',M:'failed megaconsistency check',N:'failed naught check',O:'failed climatological outlier check',R:'failed lagged-range check',S:'failed spatial consistency check',T:'failed temporal consistency check',W:'temperature too warm for snow',X:'failed bounds check',Z:'flagged by official Datzilla investigation'}[value];if(meaning)value=value+' — '+meaning;}
      if(key==='measurementFlag') {const meaning={H:element==='PRCP'?'reported zero or unquantified precipitation':({TMAX:'highest hourly temperature',TMIN:'lowest hourly temperature',TAVG:'mean of hourly temperatures'})[element],B:'precipitation summed from two 12-hour totals',D:'precipitation summed from four 6-hour totals',K:'converted from knots',L:'temperature appears lagged relative to observation hour',O:'converted from oktas',P:'missing presumed zero',T:'trace amount',W:'converted from 16-point wind-direction code'}[value];if(meaning)value=value+' — '+meaning;}
      if(key==='observationTime' && /^\d{4}$/.test(String(value)))value=String(value).slice(0,2)+':'+String(value).slice(2);
      return (labels[key]||'Provider flag')+': '+(Array.isArray(value)?value.join(', '):String(value));
    }).join(' · ')||'No flag supplied';
  }
  function failedGhcnQc(point) {
    return selectedId === 'ghcn_daily' && typeof point.flags?.qualityFlag === 'string' && point.flags.qualityFlag.trim() !== '';
  }
  function chartTickScale(values, nonnegative = false) {
    const rawLow = Math.min(...values), low = nonnegative && rawLow >= 0 ? 0 : rawLow, high = Math.max(...values);
    const padding = (high - low) * .12 || Math.max(Math.abs(high) * .05, 1);
    const rawStep = (high - low + 2 * padding) / 4, magnitude = 10 ** Math.floor(Math.log10(rawStep));
    const step = [1, 2, 2.5, 5, 10].find(value => value * magnitude >= rawStep) * magnitude;
    const first = nonnegative && low >= 0 ? Math.max(0,Math.floor((low-padding)/step)) : Math.floor((low-padding)/step), last = Math.ceil((high + padding) / step);
    const ticks = Array.from({length: last - first + 1}, (_, index) => Number(((first + index) * step).toPrecision(15)));
    return {min: ticks[0], max: ticks[ticks.length - 1], step, ticks};
  }
  function formatChartTick(value, step) {
    if (Math.abs(value) < step * 1e-8) return '0';
    if (Math.abs(value) >= 1e6 || Math.abs(value) < 1e-4) {
      const digits = Math.min(14, Math.max(0, Math.floor(Math.log10(Math.abs(value))) - Math.floor(Math.log10(step)) + 1));
      return value.toExponential(digits).replace(/(\.\d*?)0+e/, '$1e').replace(/\.e/, 'e');
    }
    return value.toLocaleString('en-US', {maximumFractionDigits: Math.min(12, Math.max(0, 1 - Math.floor(Math.log10(step))))});
  }
  function scopedPreviewKeys() {
    return selectedId==='ghcn_daily' && SiteShortlist.elements(stationHazard());
  }
  function preferredSeries(series) {
    const hasValue=p=>Number.isFinite(p.value)||Number.isFinite(p.multiDay?.value);
    const keys=scopedPreviewKeys();
    if (keys) {
      const choices=keys.map(key=>series.find(s=>s.key===key)).filter(Boolean);
      const best=choices.find(s=>s.points.some(p=>hasValue(p)&&!failedGhcnQc(p))) ||
        choices.find(s=>s.points.some(hasValue)) || choices[0];
      return series.indexOf(best);
    }
    const rain=series.findIndex(s=>s.key==='PRCP'&&s.points.some(hasValue));
    return rain>=0?rain:Math.max(0,series.findIndex(s=>s.points.some(hasValue)));
  }
  function alignGhcnPreview() {
    if(selectedId==='ghcn_daily'&&discovery&&!discovery.savedExample&&!sample)recordStations(selectedId,discovery,evidenceScope());
    if (!sample || !scopedPreviewKeys()) return;
    activeSeries=preferredSeries(sample.series);
    recordPreview(selectedId,sample,evidenceScope(),Boolean(savedLabel));
  }
  function chartLegend(symbols, m) {
    const missing = (m.missing?.length || 0) - m.multiDayMissing;
    const labels = {
      bar: 'Daily amount', line: 'Consecutive readings', point: 'Reported value', zero: 'Zero',
      trace: 'Trace amount', missing: (m.daily ? 'Missing day' : 'Missing reading') + (missing === 1 ? '' : 's') + ' (' + missing + ')',
      multi: 'Multi-day total only (' + m.multiDayMissing + ')',
      estimated:'Estimated', revised:'Revised', estimatedRevised:'Estimated and revised',
      failed: 'Failed quality check', preliminary: selectedId === 'usgs_streamflow' ? 'Provisional' : 'Preliminary',
      ambiguous: 'Reported zero or unquantified precipitation (H)', presumed: 'Presumed zero (amount unknown)'
    };
    const legend = node('ul', {class:'sc-chart-key', 'aria-label':'Chart symbols'});
    for (const [key, label] of Object.entries(labels)) {
      if (symbols.has(key)) legend.append(node('li', {'data-legend-key':key}, node('span', {class:'sc-chart-symbol', 'aria-hidden':'true'}, key === 'missing' ? '×' : (key === 'presumed' || key === 'ambiguous') ? '?' : ''), label));
    }
    return legend;
  }
  function chartCountDetails(m, key) {
    const accumulation = key === 'PRCP' || key === 'SNOW';
    const counts = node('dl', {class:'sc-chart-counts'});
    const count = (label, value) => counts.append(node('div', {}, node('dt', {}, label), node('dd', {}, String(value))));
    count('Numeric values returned', m.numeric.length);
    if (m.expected !== null) {
      count(m.daily ? 'Expected reporting days' : 'Expected reporting intervals', m.expected);
      count('Dates or times without a record', m.absent);
    }
    count(accumulation ? 'Returned missing values without a multi-day total' : 'Missing values in returned records', m.returnedMissing - m.multiDayMissing);
    if (accumulation) {
      count('Daily values unavailable with a multi-day total', m.multiDayMissing);
      count('Multi-day totals reported', m.multiDay.length);
      if(m.ambiguousRainCount){count('Reported zeros with indeterminate amount (H)',m.ambiguousRainCount);count('Quantified daily amounts',m.quantifiedCount);}
    }
    if (selectedId === 'ghcn_daily') count('Daily records with a failed quality flag', m.failedCount);
    if (m.preliminarySourceCount) count('Numeric values from preliminary NWS CF6 reports',m.preliminarySourceCount);
    if (selectedId === 'usgs_streamflow') {
      count('Daily means marked estimated',m.estimatedCount);
      count('Daily means marked revised',m.revisedCount);
    }
    const details = node('details', {class:'sc-disclosure sc-chart-detail'}, node('summary', {}, 'Counts and calculation details'), counts);
    if (m.kind === 'bars') details.append(p('The subtotal and maximum use quantified daily amounts with no failed provider quality flag. Traces have unknown magnitude. Missing days, presumed zeros, indeterminate H-flagged zeros and separate multi-day totals contribute no measured amount to these statistics.', 'sc-station-note'));
    if (m.lowerBound) details.append(p('The ≥ symbol marks a lower bound if the included nonnegative amounts are valid.', 'sc-station-note'));
    return details;
  }
  function chartMultiDayReports(m, unit, fmt, dates) {
    if (!m.multiDay.length) return null;
    const multiple = m.multiDay.length > 1;
    const box = multiple ? node('details', {class:'sc-multiday sc-disclosure'}, node('summary', {}, m.multiDay.length + ' separate multi-day totals')) : node('div', {class:'sc-multiday'});
    for (const point of m.multiDay) {
      const total = point.multiDay, last = new Date(point.time.slice(0,10) + 'T00:00:00Z');
      const first = total.days ? new Date(+last - (total.days - 1) * 86400000) : null;
      const range = first ? dates.formatRange(first, last) : 'Reported ' + dates.format(last);
      const timing = first && first.toISOString().slice(0,10) < sample.window.start ? ' This interval starts before the preview.' : '';
      const flagged = [total.attributes, total.daysAttributes].some(a => typeof a === 'string' && a.split(',')[1]?.trim());
      const status = flagged ? ' NOAA flagged the total or its duration. See the observation table.' : '';
      box.append(node('p', {}, node('strong', {}, 'Separate multi-day total · ' + SiteObservationChart.multiDayAmount(total,fmt(total.value)+' '+unit) + (first ? ' over ' + total.days + (total.days === 1 ? ' day' : ' days') : ' · duration unknown')),
        node('span', {}, range + '.' + timing + (Number.isFinite(point.value) ? ' A separate daily value was reported.' : '') + status)));
    }
    box.append(p('The daily subtotal excludes '+(multiple?'these reports.':'this report.'), 'sc-station-note'));
    return box;
  }
  function renderChart(series) {
    const m=SiteObservationChart.model(series,sample.window,selectedId);
    const unit=displayUnit(series.unit),figure=node('figure',{class:'sc-chart','data-chart-kind':m.kind},p(series.label+' · '+unit,'sc-chart-title'));
    const fmt=value=>Number(value.toPrecision(9)).toLocaleString('en-US',{maximumFractionDigits:6});
    const dates = new Intl.DateTimeFormat('en-US', {timeZone:'UTC', month:'short', day:'numeric', year:'numeric'});
    const shortDates = new Intl.DateTimeFormat('en-US', {timeZone:'UTC', month:'short', day:'numeric', ...(sample.window.start.slice(0,4) !== sample.window.end.slice(0,4) ? {year:'numeric'} : {})});
    if(selectedId==='ghcn_daily'&&m.failedCount)figure.append(p('NOAA flagged '+m.failedCount+' of '+m.rows.length+' returned daily rows. The daily statistics exclude values that failed a quality check.','sc-callout'));
    if(m.ambiguousRainCount)figure.append(p('NOAA reported zero with flag H on '+m.ambiguousRainCount+' day(s). This can mean zero or precipitation whose amount could not be calculated. These entries are excluded from the measured subtotal and maximum.','sc-callout'));
    if(m.presumedZeroCount){
      const count=m.presumedZeroCount;
      figure.append(p('NOAA marked '+count+(count===1?' day':' days')+' as missing presumed zero (P). The daily amount is unknown. Totals and maxima exclude these entries.'+(m.sum===null?' A measured total is unavailable for this preview.':''),'sc-callout'));
    }
    if(m.sum!==null){
      const label=m.complete&&!m.traceCount?'Preview-period total':'Reported subtotal';
      const peaks=m.peakRows;
      const cf6Peaks=peaks.filter(point=>point.preliminarySource).length;
      const when=(peaks.length>2?'On '+peaks.length+' days':peaks.map(point=>shortDates.format(point.ms)).join(' and '))+(cf6Peaks?(cf6Peaks===peaks.length?' · Preliminary NWS CF6 source':' · Mixed sources, including preliminary NWS CF6'):'');
      figure.append(node('div',{class:'sc-chart-stats'},node('div',{},node('strong',{},(m.lowerBound?'≥ ':'')+fmt(m.sum)+' '+unit),node('span',{},label)),m.peak?node('div',{},node('strong',{},fmt(m.peak.value)+' '+unit),node('span',{},'Highest daily amount'),node('small',{},when)):null));
    }else if(m.peak){
      const usgs=selectedId==='usgs_streamflow',coops=selectedId==='noaa_coops_water_level';
      const status=usgs?SiteObservationChart.usgsStatus(m.peak.flags):coops?SiteObservationChart.waterStatus(series.key,m.peak.flags):[];
      const ties=m.peakRows;
      const when=usgs&&ties.length>1?' on '+ties.length+' days (first '+m.peak.time+')':' on '+m.peak.time+(ties.length>1?' · first of '+ties.length+' tied observations':'');
      const sameStatus=!usgs||ties.every(point=>SiteObservationChart.usgsStatus(point.flags).join(' · ')===status.join(' · '));
      const qualification=!sameStatus?' · provider flags vary across tied days':status.length?' · '+status.join(' · '):'';
      figure.append(p((usgs?'Highest daily mean':'Highest value in this preview')+' · '+fmt(m.peak.value)+' '+unit+when+qualification+(m.peak.preliminarySource?' · Preliminary NWS CF6 source':'')+'.','sc-chart-qualification'));
    }
    if(m.flaggedPeak)figure.append(p('Highest flagged value · '+fmt(m.flaggedPeak.value)+' '+unit+' on '+m.flaggedPeak.time+'. '+flagText(m.flaggedPeak.flags,series.key)+'.','sc-chart-qualification'));
    if(m.inferredCount)figure.append(p('NOAA marked '+m.inferredCount+' of '+m.numeric.length+' numeric heights as inferred. Statistics retain these heights.','sc-chart-qualification'));
    const traceValues=m.numeric.filter(point=>point.trace&&!point.failed).length;
    const coverage=m.expected===null?m.numeric.length+' numeric '+(m.numeric.length===1?'value':'values')+' returned. Coverage is unknown because the reporting interval or timestamp alignment is uncertain.':
      (m.daily?(m.presumedZeroCount||m.ambiguousRainCount||m.failedCount?'Numeric entries returned for ':'Daily values reported on '):'Values reported at ')+m.numeric.length+' of '+m.expected+(m.daily?(m.expected===1?' day':' days'):(m.expected===1?' expected time':' expected times'))+
      (traceValues?' · '+traceValues+(traceValues===1?' trace':' traces')+' excluded from the subtotal':'')+'.';
    const missingDates=selectedId==='usgs_streamflow'&&SiteObservationChart.missingDailyDates(m);
    figure.append(p(coverage+(missingDates?' Missing daily means on '+missingDates+'.':''),'sc-chart-completeness sc-value-count'));
    if(m.preliminarySourceCount)figure.append(p('Preliminary NWS CF6 source · '+m.preliminarySourceCount+' of '+m.numeric.length+' reported values.','sc-chart-qualification'));
    const multi=chartMultiDayReports(m,unit,fmt,dates),detail=chartCountDetails(m,series.key);
    if(!m.numeric.length){if(multi)figure.append(multi);figure.append(detail);return figure;}
    const symbols=new Set();
    const NS='http://www.w3.org/2000/svg',svgNode=(tag,attrs={},text)=>{const n=document.createElementNS(NS,tag);for(const [k,v]of Object.entries(attrs))n.setAttribute(k,String(v));if(text!==undefined)n.textContent=text;return n;};
    const day=86400000, height=235;
    const svg=svgNode('svg',{role:'img','aria-label':series.label+' raw sample values in '+unit+'; '+sample.window.start+' to '+sample.window.end});
    const viewport=node('div',{class:'sc-chart-scroll',role:'group',tabindex:'0','aria-label':'Observation chart. Use Left and Right arrow keys to inspect readings, or Home and End for the first and last.'},svg);
    const hint=p('Scroll sideways to see all dates.','sc-chart-scroll-hint');hint.hidden=true;
    const readout=node('output',{class:'sc-chart-reading','aria-live':'polite'});
    let inspected=-1, drawnWidth=0;
    viewport.addEventListener('keydown',event=>{
      if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
      event.preventDefault();
      const marks=svg.querySelectorAll('[data-observation]');
      if (!marks.length) return;
      if(inspected>=0)marks[inspected]?.removeAttribute('data-inspected');
      inspected=event.key==='Home'?0:event.key==='End'?marks.length-1:Math.max(0,Math.min(marks.length-1,inspected+(event.key==='ArrowRight'?1:-1)));
      marks[inspected].setAttribute('data-inspected','true');
      readout.textContent=marks[inspected].querySelector('title').textContent;
      if (viewport.scrollWidth > viewport.clientWidth) {
        const mark = marks[inspected].getBoundingClientRect(), bounds = viewport.getBoundingClientRect();
        if (mark.right > bounds.right) viewport.scrollLeft += mark.right-bounds.right+5;
        else if (mark.left < bounds.left) viewport.scrollLeft -= bounds.left-mark.left+5;
      }
    });
    const values=m.numeric.map(p=>p.value),scale=chartTickScale(values,m.kind==='bars'||['SNWD','AWND','WDF2','WDF5','WSF2','WSF5'].includes(series.key)||selectedId==='usgs_streamflow');
    const pad=m.daily?day/2:(m.start===m.end?(m.cadence||3600000)/2:0),tMin=m.start-pad,tMax=m.end+pad;
    const isolated=new Set(m.segments.filter(segment=>segment.length===1).map(segment=>segment[0].ms));
    function draw(width) {
      if(width===drawnWidth)return;
      drawnWidth=width;svg.textContent='';svg.setAttribute('viewBox','0 0 '+width+' '+height);
      const x=time=>60+(time-tMin)/(tMax-tMin||1)*(width-82),y=value=>18+(scale.max-value)/(scale.max-scale.min)*170;
      for(const value of scale.ticks){const yy=y(value);svg.append(svgNode('line',{x1:60,x2:width-22,y1:yy,y2:yy,stroke:value===0?'#5f7268':'#d5ddd7','stroke-width':value===0?1.5:1}),svgNode('text',{x:51,y:yy+4,'text-anchor':'end'},formatChartTick(value,scale.step)));}
      for(const gap of m.missing||[]){
        const isTotal=gap.kind.startsWith('multi-day'),mark=svgNode('path',{d:isTotal?'M'+x(gap.ms)+' 193l5 5l-5 5l-5 -5z':'M'+(x(gap.ms)-3)+' 195l6 6m0 -6l-6 6',fill:'none',stroke:isTotal?'#24589a':'#8b343b','stroke-width':1.5,'data-missing':gap.kind});
        const stamp=new Date(gap.ms).toISOString();
        mark.append(svgNode('title',{},(m.daily?stamp.slice(0,10):stamp)+': '+gap.kind));svg.append(mark);
        symbols.add(isTotal?'multi':'missing');
      }
      for(const segment of m.segments.filter(s=>s.length>1)){
        svg.append(svgNode('path',{d:segment.map((p,i)=>(i?'L':'M')+x(p.ms)+' '+y(p.value)).join(' '),fill:'none',stroke:'#17624e','stroke-width':1.6,'data-observation-line':'true'}));
        symbols.add('line');
      }
      const barWidth=Math.max(1,Math.min(40,(width-82)*(m.cadence||day)/(tMax-tMin||day)*0.7));
      for(const point of m.numeric){
        const cx=x(point.ms),cy=y(point.value),fill=point.failed?'#ae6419':point.provisional?'#fff':'#17624e';let mark;
        if(point.ambiguousRain){
          mark=svgNode('text',{x:cx,y:203,'text-anchor':'middle','font-weight':'bold',fill:'#79561c','data-indeterminate':'true'},'?');
          symbols.add('ambiguous');
        }else if(point.presumedZero){
          mark=svgNode('text',{x:cx,y:203,'text-anchor':'middle','font-weight':'bold',fill:'#79561c','data-presumed':'true','data-quality-failure':String(point.failed)},'?');
          symbols.add('presumed');
        }else if(point.trace&&!point.failed){
          mark=svgNode('path',{d:'M'+cx+' '+(y(0)-7)+'l-5 8h10Z',fill:'#624b96',stroke:'#493474','data-trace':'true'});
          symbols.add('trace');
        }else if(m.kind==='bars'&&point.value!==0){
          mark=svgNode('rect',{x:cx-barWidth/2,y:Math.min(cy,y(0)),width:barWidth,height:Math.max(1,Math.abs(y(0)-cy)),fill,stroke:point.failed?'#79440e':'#17624e','data-observation-bar':'true','data-quality-failure':String(point.failed)});
          symbols.add(point.failed?'failed':'bar');
        }else if(point.failed){
          mark=svgNode('rect',{x:cx-3.5,y:cy-3.5,width:7,height:7,fill,stroke:'#79440e','data-quality-failure':'true'});
          symbols.add('failed');
        }else if(point.estimated||point.revised){
          const symbol=point.estimated&&point.revised?'estimatedRevised':point.estimated?'estimated':'revised';
          const shape={estimated:'M0 -5L5 0L0 5L-5 0Z',revised:'M-4 -4H4V4H-4Z',estimatedRevised:'M0 -5L5 4H-5Z'}[symbol];
          mark=svgNode('path',{d:shape,transform:'translate('+cx+' '+cy+')',fill:point.provisional?'#fff':'#604878',stroke:'#48335e','stroke-width':1.6,'data-estimated':String(point.estimated),'data-revised':String(point.revised),'data-preliminary':String(point.provisional)});
          symbols.add(symbol);
          if(point.provisional)symbols.add('preliminary');
        }else{
          const zero=m.kind==='bars'&&point.value===0;
          const dense=m.kind==='line' && m.numeric.length>100 && !isolated.has(point.ms);
          mark=svgNode('circle',{cx,cy,r:dense?(point.provisional?1.7:0.65):3.4,fill:zero?'#fff':fill,stroke:point.provisional?'#8c570e':'#17624e','stroke-width':point.provisional?1.5:dense?.4:1,'data-zero':String(zero),'data-preliminary':String(point.provisional)});
          symbols.add(point.provisional?'preliminary':zero?'zero':'point');
        }
        mark.setAttribute('data-observation','true');mark.setAttribute('data-time',point.time);mark.setAttribute('data-value',point.value);
        mark.append(svgNode('title',{},point.time+': '+(point.trace?'trace (provider value '+point.value+')':point.value)+' '+unit+'; flags: '+flagText(point.flags,series.key)));svg.append(mark);
      }
      const intervals=m.daily?Math.round((m.end-m.start)/day):Math.ceil((m.end-m.start)/(m.cadence||60000));
      const tickCount=Math.min(intervals+1,Math.max(2,Math.floor((width-82)/(m.daily?51:105))));
      const ticks=[m.start];
      // Integer strides avoid adjacent day labels when fit requires skipping dates.
      const stride=Math.max(1,Math.ceil(intervals/Math.max(1,tickCount-1)));
      for(let i=stride;i<intervals;i+=stride){
        const time=m.start+i*(m.daily?day:m.cadence||60000);
        if(x(m.end)-x(time)>=(m.daily?48:105))ticks.push(time);
      }
      if(m.end>m.start)ticks.push(m.end);
      for(const [i,time]of ticks.entries()){
        const iso=new Date(time).toISOString(),label=m.daily?iso.slice(5,10):iso.slice(5,10)+' '+iso.slice(11,16);
        svg.append(svgNode('text',{x:x(time),y:220,'data-time-tick':'true','text-anchor':m.daily?'middle':i===0?'start':i===ticks.length-1?'end':'middle'},label));
      }
      if(inspected>=0)svg.querySelectorAll('[data-observation]')[inspected]?.setAttribute('data-inspected','true');
    }
    draw(600);
    if(typeof ResizeObserver==='function'){
      chartResizeObserver=new ResizeObserver(()=>{
        if(!viewport.isConnected||!viewport.clientWidth)return;
        draw(Math.round(svg.getBoundingClientRect().width));hint.hidden=viewport.scrollWidth<=viewport.clientWidth+1;
      });
      chartResizeObserver.observe(viewport);
    }
    figure.append(viewport,hint,p(sample.window.start+' → '+sample.window.end+(m.daily?' · provider reporting dates':' · UTC'),'sc-chart-axis-note'),readout,chartLegend(symbols,m));
    if(m.kind==='bars'){
      if(symbols.has('trace'))figure.append(node('figcaption',{},'A trace is an amount too small to measure.'));
    }else figure.append(node('figcaption',{},(symbols.has('line')?'Lines join consecutive readings and break at gaps or failed quality checks.':'Points show individual observations. Gaps are left open.')+(selectedId==='usgs_streamflow'?' Daily means can miss instantaneous peaks.':m.daily&&symbols.has('line')?' Each point summarizes one reporting day.':'')));
    if(multi)figure.append(multi);
    figure.append(detail);
    return figure;
  }

  function filename() {
    const stem = selectedId + '_' + sample.station.id.replace(/[^A-Za-z0-9_-]/g, '-') + '_' + sample.window.start + '_' + sample.window.end;
    if (selectedId !== 'noaa_coops_water_level') return stem;
    const product = sample.window.product || sample.series?.[0]?.key;
    const datum = sample.provenance?.datumCode || sample.window.datum || sample.provenance?.datum?.match(/^([A-Z0-9]+)(?:\s|$)/)?.[1];
    return [stem, product, datum].filter(Boolean).join('_');
  }
  function downloadOriginalPreview() {
    const name = sample.rawFormat === 'dly' ? sample.station.id + '_full_station_record.dly' : filename() + '.' + sample.rawFormat;
    download(sample.rawBytes || sample.rawText, sample.rawMime, name, true);
  }
  function download(text, mime, name, original=false) {
    if(original)name=name.replace(/(\.csv\.gz|\.[^.]+)$/i,originalBuildSuffix+'$1');
    else if(/json/.test(mime||''))text=JSON.stringify({...JSON.parse(text),inventoryBuild:buildIdentity},null,2)+'\n';
    else if(name.endsWith('.py')){
      const comment='# Inventory build: '+buildIdentity.id+'\n';
      text=text.startsWith('#!')?text.replace(/^(#![^\n]*\n)/,'$1'+comment):comment+text;
    }else if(!/^(text\/csv|text\/html)/.test(mime))text+='\nInventory build: '+buildIdentity.id+'\n';
    saveDownload(text,mime,name);
  }
  function saveDownload(text,mime,name){
    const url = URL.createObjectURL(new Blob([text], {type: mime || 'application/octet-stream'}));
    const anchor = node('a', {href: url, download: name}); document.body.append(anchor); anchor.click(); anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function candidateSnapshot(includeStations = true) {
    if (!discovery) {
      if(selectedId==='nrcs_snotel_daily_swe')return {productId:selectedId,query,metadataScreening:snotelSummary(accessProfile(selectedId,query).stationDirectory),
        directoryCheckedAt:data.snotelStations.directoryCheckedAt,source:data.snotelStations.sourceUrl,qualification:'Directory dates only. Daily SWE must be checked separately.'};
      if(selectedId==='grdc_discharge'&&grdc.catalogue&&grdc.query===query)return {productId:selectedId,query,metadataScreening:grdcSummary(),
        directory:grdc.catalogue.name,qualification:'Year ranges from the imported catalogue only. Daily and monthly values must be checked separately.'};
      return null;
    }
    const coverage=directorySummary();
    return {productId: selectedId, query, loadedCandidateCount: discovery.stations.length, metadataScreening:coverage,
      distanceDefinition: query.mode === 'area' ? 'Zero inside/on boundary; otherwise minimum distance to original polygon boundary, including holes.' : 'Distance to submitted project point.',
      distanceMethod: window.SiteGeometry.distanceMethod, complete: coverage.complete, paginationComplete: discovery.paginationComplete === true,
      incomplete: !coverage.complete, savedExample: !!discovery.savedExample, cancelled: !!discovery.cancelled, error: discovery.error || null,
      ...(selectedId==='ghcn_daily'?{directorySource:discovery.directorySource||'ghcn-search',emptyTilesTotal:discovery.emptyTilesTotal,
        searchTilesTotal:discovery.searchTilesTotal,providerSearchComplete:discovery.complete===true}:{}),
      searchedRecordsTotal: discovery.searchedRecordsTotal ?? null, unlocatedRecordsTotal: discovery.unlocatedRecordsTotal ?? null, continuation: discovery.continuation || null,
      requests: discovery.requests || [], notes: discovery.notes || [], historicalBatches: discovery.batchHistory || [],
      stations: includeStations ? discovery.stations.map(s=>({...s,periodCheck:stationDateLabel(s)})) : undefined,
      ...(discovery.emptyPreview ? {emptyPreview:discovery.emptyPreview} : {}),
      ...(selectedId === 'noaa_coops_water_level' ? {coopsScreening: {...coopsCounts(), lastCheck: discovery.coopsPreflight || null,
        qualification: 'Metadata matches describe the explicitly selected water-level product/date/datum inventory only. Directory completion, attempted checks and actual preview responses are separate. Every loaded station remains exported, including mismatches and unchecked stations.'}} : {}),
      qualification: coverage.emptyDirectory||coverage.locationsOnly||coverage.partialDirectory?coverage.summary:
        'Counts describe unique station locations and listed periods across all pages read, including stations outside the requested dates. A metadata match is not a count of observations. Check individual values, gaps and station suitability separately.'};
  }
  function exportStations() {
    if (!discovery || dirty) return;
    const product = byId.get(selectedId);
    download(JSON.stringify({tool: 'Climate-Hazard Dataset Inventory ' + data.meta.revision, exportedAt: new Date().toISOString(),
      catalogRevision: data.meta.revision, screeningMetadata, screeningRule: rules[selectedId], sourceRecord: product,
      candidateSearch: candidateSnapshot(), referencedSources: Object.fromEntries(product.evidence_ids.filter(id => data.sources[id]).map(id => [id, data.sources[id]]))}, null, 2) + '\n', 'application/json', selectedId + '_all-loaded-candidates_' + query.start + '_' + query.end + '.json');
  }
  function exportProvenance() {
    if (!sample) return;
    const product = byId.get(selectedId),series=sample.series?.[activeSeries];
    const evidenceIds = [...new Set([...product.evidence_ids, ...(rules[selectedId]?.evidence_ids || [])])];
    const referencedSources = Object.fromEntries(evidenceIds.filter(id => data.sources[id]).map(id => [id, data.sources[id]]));
    const manifest = {tool: 'Climate-Hazard Dataset Inventory ' + data.meta.revision, exportedAt: new Date().toISOString(), mode: savedLabel ? 'saved-real-example' : 'live-response', example: savedLabel || null,
      catalogRevision: data.meta.revision, screeningMetadata, screeningRule: rules[selectedId], referencedSources,
      query, productId: selectedId, productName: product.product_name, hazardGroup:hazardFilter||'all',requestedMeasurement:measurementChoice()?.[1]||null,
      selectedSeries:series?{key:series.key,label:series.label,unit:series.unit}:null,measurementFit:measurementFitNote()||null,
      screening: resultFor(selectedId), station: sample.station, candidateSearch: candidateSnapshot(false),
      previewRequestWindow: sample.window, requestedWindow: sample.requestedWindow, requests: sample.requests, discoveryRequests: discovery ? discovery.requests : [], providerProvenance: sample.provenance,
      units: sample.series.map(s => ({variable: s.key, unit: s.unit})), returnedValueSummaries: sample.summaries || [], notes: sample.notes, scientificLimits: product.limitations, nonUses: product.non_uses,
      documentationUrl: product.documentation_url, accessUrl: product.access_url, licenseUrl: product.license_url || null, licenseNotes: product.license_notes, commercialUseStatus: product.commercial_use_status,
      qualification: 'Availability screening and a bounded provider response. No claim of site representativeness, scientific accuracy, completeness outside the stated sample or fitness for purpose.'};
    const stem = filename() + (selectedId === 'noaa_coops_water_level' ? originalBuildSuffix : '');
    download(JSON.stringify(manifest, null, 2) + '\n', 'application/json', stem + '_provenance.json');
  }
  function exportStationCSV() {
    if (dirty || !discovery?.stations.length) return;
    const product = byId.get(selectedId);
    const rows = [['Station ID','Station name','Dataset','Provider','ID network code','ID network','Latitude','Longitude','Distance (km)','Distance reference','Spatial relation',
      'Elevation (m)','Elevation note','Drainage area (mi²)','Hydrologic unit code','Site type','Station record start','Station record end','Element or series periods','Reported series units','Catalog unit guidance',
      'Water-level product','Datum','Inventory status','Location caution','Project','Requested start','Requested end','Search status','Documentation','Inventory build']];
    if(selectedId==='usgs_streamflow')rows[0].push('Contributing drainage area (mi²)');
    rows[0].push('Record checked','Period check (metadata)');
    const {scope,locationsOnly,partialDirectory}=directorySummary();
    const searchStatus = locationsOnly?'NOAA station file · Locations only · Dates unresolved':partialDirectory?'NOAA search boxes with unresolved coverage':
      discovery.savedExample ? 'Saved example only' : discovery.complete ? 'Complete for provider query' : 'Incomplete provider search';
    const reference = query.mode==='area' ? 'Original footprint (0 inside or on boundary)' : 'Project point';
    for (const s of discovery.stations) {
      const net = selectedId==='ghcn_daily' ? SiteProviders.ghcnNetwork(s.id) : {};
      const series = s.seriesMetadata||[], elements = s.variables||[];
      const coops = s.coopsAvailability;
      const periods = [...elements,...series,...(coops?.selectedPeriods||[])].map(v=>[v.key||v.id||v.product||'Series',v.first||v.start||'unknown','to',v.last||v.end||'unknown'].join(' ')).join(' | ');
      rows.push([s.id,s.name,product.product_name,product.provider,s.networkCode??net.networkCode,s.networkLabel??net.networkLabel,s.lat,s.lon,s.distanceKm,reference,s.relation,
        s.elevationM??(selectedId==='ghcn_daily'?s.elevation:null),s.elevationNote,s.drainageArea,s.hydrologicUnitCode,s.siteType,s.start,s.end,periods,
        [...new Set(series.map(v=>v.unit).filter(Boolean))].join(' | '),product.units,s.coopsProduct,coops?.selectedDatum,coops?.label,s.locationConflict?.message,
        siteLabel(query),query.start,query.end,searchStatus,product.documentation_url,buildIdentity.id]);
      if(selectedId==='usgs_streamflow')rows.at(-1).push(s.contributingDrainageArea);
      rows.at(-1).push(scope,stationDateLabel(s).label);
    }
    download(app.makeCSV(rows),'text/csv;charset=utf-8',selectedId+'_stations_'+query.start+'_'+query.end+'.csv');
  }
  function footprintLabel() {
    if (query.mode!=='area') return 'Point '+query.lat+'°, '+query.lon+'° · station radius '+query.radiusKm+' km';
    const boxes = SiteGeometry.searchBoxes({...query,bufferKm:0});
    const bounds = boxes.map(b=>b.map(n=>Number(n.toFixed(3))).join(', ')).join(' / ');
    return query.geometry.type+' · bounds W, S, E, N ('+bounds+') · station buffer '+query.bufferKm+' km';
  }
  function spatialFindings(result) {
    if(result.maskQualification)return [result.spatial,result.maskQualification];
    return ['near','partial'].includes(result.spatialRelation)?[result.spatial]:[];
  }
  function exportScreeningCSV() {
    if (dirty || hazardFilter===null) return;
    const footprint = footprintLabel(), group = data.hazard_groups.find(g=>g.id===hazardFilter)?.label || 'All hazard groups';
    const rows = [['Project','Location and footprint','Requested start','Requested end','Hazard group','Product ID','Dataset','Provider','Screening outcome','Spatial relation','Temporal finding','Time-scale check','Spatial-scale check',
      'Variable','Units','Spatial support','Time support','First screening reason','First documented limitation','Documentation','Provider access','Inventory build','Shortlist rank','Availability evidence','Evidence scope','Evidence checked','Evidence source']];
    const ranked=[...shortlistIds(scopedResults())];
    const boundary = query.areaSource;
    const isHuc = /^huc(2|4|6|8|10|12)$/.test(boundary?.hucKind || boundary?.kind);
    const basinFacts=boundary?.kind==='global-basin'?SiteGlobalBasins.facts(boundary):boundary?.censusKind?
      [['Reported Census ID',boundary.id],['Boundary geometry SHA-256',boundary.reportedGeometrySha256],['Boundary attribution',boundary.note]]:
      !isHuc && boundary?.processing && (boundary.kind==='user-upload'||boundary.operation||/Split provider rings/.test(boundary.processing))?
      [['Boundary preparation',boundary.processing],['Boundary geometry SHA-256',boundary.geometrySha256||boundary.reportedGeometrySha256]]:[];
    rows[0].push(...basinFacts.map(([label])=>label));
    if (isHuc) rows[0].push('HUC level','HUC code','WBD feature load date','Boundary tolerance (degrees)','Boundary geometry SHA-256','Boundary attribution');
    rows[0].push('vertical_reference','terms_id','commercial_use_status','redistribution_status');
    for (const r of scopedResults()) {
      const v = byId.get(r.productId);
      const scale = dimension=>(r.resolutionChecks||[]).filter(c=>c.dimension===dimension).map(c=>c.label+'. '+c.detail).join(' ');
      rows.push([siteLabel(query),footprint,query.start,query.end,group,r.productId,v.product_name,v.provider,r.label,r.spatialRelation,[r.temporal,...(r.temporalQualifications||[])].join(' · '),scale('time'),scale('space'),
        v.variable,v.units,v.spatial_support,v.temporal_support,[...new Set([r.reasons?.[0],...(r.status==='excluded'?[]:spatialFindings(r))].filter(Boolean))].join(' · '),v.limitations?.[0],v.documentation_url,v.access_url,buildIdentity.id,
        ranked.indexOf(r.productId)+1||'',evidenceFor(r.productId)?.label||'Catalog screening',evidenceFor(r.productId)?.detail||'',evidenceFor(r.productId)?.checkedAt||'',evidenceFor(r.productId)?.source||'']);
      if (isHuc) rows.at(-1).push(boundary.level,boundary.id,boundary.featureLoadDate,boundary.maxAllowableOffsetDegrees,
        boundary.geometrySha256 || boundary.reportedGeometrySha256,(boundary.footprintVerified?'Saved geometry verified against USGS WBD':boundary.kind === 'project-link' ? 'User-supplied; attribution unverified' : 'Retrieved from USGS WBD')+(boundary.requestedDetail==='screening'&&!boundary.generalized?' · full source used after screening topology check':'')+(boundary.touchingRingsDissolved?' · touching rings dissolved':boundary.providerRingsSplit?' · rings split at identical source vertices':''));
      rows.at(-1).push(...basinFacts.map(([,value])=>value??''));
      rows.at(-1).push(v.vertical_reference||'',v.license_id,v.commercial_use_status,v.redistribution_status);
    }
    const screened=new Set(rows.slice(1).map(row=>row[5])), historicalOnly=new Set();
    for(const item of keptResults){
      if(screened.has(item.productId)||historicalOnly.has(item.productId))continue;
      const row=Array(rows[0].length).fill('');
      row[5]=item.productId;row[6]=item.productName;row[8]='Kept in an earlier scope. See the recorded result.';
      rows.push(row);historicalOnly.add(item.productId);
    }
    rows[0].push('Shared inputs','Kept historical results (JSON)','Relationships among kept products','Requested measurement','Saved and current relationship evidence (JSON)','Measurement details (JSON)','Original catalog prose attribution');
    const guidance=SiteKeptResults.lineageView(keptResults,keptLineage);
    const requestedMeasurement=measurementChoice()?.[1]||'';
    const reuse=data.meta.reuse;
    for(const row of rows.slice(1)){
      const kept=keptResults.filter(r=>r.productId===row[5]);
      const current=screened.has(row[5]), measured=current?measurementFacts(row[5]):[];
      row.push(byId.get(row[5]).dependence_notes,kept.length?JSON.stringify(kept):'',kept.length?(guidance.selectionChanged?guidance.current:guidance.recorded??guidance.current).map(note=>note.text).join(' '):'',current?requestedMeasurement:'',
        kept.length?JSON.stringify(guidance):'',measured.length?JSON.stringify(measured):'',[reuse.credit,reuse.source,reuse.originalCatalogProse.license,reuse.originalCatalogProse.url,reuse.originalCatalogProse.conditions,reuse.thirdParty].join(' · '));
    }
    download(app.makeCSV(rows),'text/csv;charset=utf-8','site-screen_'+query.start+'_'+query.end+'.csv');
  }
  function emptyGhcnBrief(coverage){
    const request=discovery&&selectedId==='ghcn_daily'?discovery.requests?.at(-1)?.url:evidenceFor('ghcn_daily')?.source;
    return node('section',{},node('h2',{},'GHCN-Daily station directory'),p(coverage.summary),
      request?link(request,'NOAA directory request'):null,request?' · ':null,link(SiteProviders.ghcnLocationsUrl,'Check NOAA station file'));
  }
  function briefStation() {
    const station=discovery?.stations.find(s=>s.id===selectedStationId) || sample?.station;
    if (!station) {
      const coverage=discovery?directorySummary():selectedId==='grdc_discharge'&&grdc.catalogue&&grdc.query===query?grdcSummary():
        selectedId==='nrcs_snotel_daily_swe'?snotelSummary(accessProfile(selectedId,query).stationDirectory):null;
      if(coverage?.emptyDirectory)return emptyGhcnBrief(coverage);
      return coverage?node('section',{},node('h2',{},'Station directory'),p(coverage.summary+(coverage.locationsOnly?'':' These checks use listed periods only.'))):null;
    }
    const location=query.mode==='area' && station.relation==='inside'?'Inside project area':
      Number.isFinite(station.distanceKm)?station.distanceKm.toFixed(2)+' km from the project '+(query.mode==='area'?'boundary':'point'):'';
    const block=node('section',{},node('h2',{},'Selected station'),p([station.name,station.id,location].filter(Boolean).join(' · ')));
    if(discovery)block.append(p(directorySummary().summary),p(['Metadata',stationDateLabel(station).label,listedPeriods(station)].filter(Boolean).join(' · ')));
    if(station.locationSource)block.append(link(station.locationSource.url,'NOAA station file'),p('Location file checked '+station.locationSource.checkedAt));
    const coops=selectedId==='noaa_coops_water_level';
    const areaFacts=gaugeAreaFacts(station);
    if(areaFacts.length)block.append(node('dl',{class:'sc-facts'},areaFacts.map(([key,value])=>fact(key,value))),
      p(gaugeAreaNote));
    if (coops) {
      const availability=coopsStatus(station);
      block.append(p('Current selection · '+SiteCoopsAvailability.productSpec({coopsProduct}).label+' · '+(availability.selectedDatum?'datum '+availability.selectedDatum:'datum unselected')));
    }
    if (!sample || sample.station.id!==station.id) {
      block.append(p(coops?'No observation preview is displayed for this selection.':'No observation preview retrieved for this station.'));
      const earlier=coops && evidenceFor(selectedId);
      if (earlier?.stationId===station.id) {
        block.append(p((earlier.savedPreview?'Earlier saved preview':'Earlier provider preview')+' · '+earlier.detail),link(earlier.source,'Earlier NOAA observation request'));
      }
      return block;
    }
    const series=sample.series?.[activeSeries], stamp=sample.requests?.at(-1)?.retrievedAt || sample.provenance?.retrievedAt;
    block.append(p([savedLabel?'Saved provider preview':'Provider preview',previewPeriod(sample.window),stamp?'retrieved '+stamp:''].filter(Boolean).join(' · ')));
    const missing=missingPreviewMessage(previewCounts());
    if (missing) block.append(p(missing));
    if (!series) {block.append(p('No series returned.'));return block;}
    const model=SiteObservationChart.model(series,sample.window,selectedId), unit=displayUnit(series.unit);
    const amount=v=>Number(v.toPrecision(9)).toLocaleString('en-US',{maximumFractionDigits:6})+' '+unit;
    const datum=sample.provenance?.datumCode || sample.provenance?.datum;
    block.append(p([series.label,unit,datum?'datum '+datum:'',model.numeric.length+' numeric '+(model.expected===null?'values (expected count unknown)':'of '+model.expected+' expected')].filter(Boolean).join(' · ')));
    const facts=[];
    if (model.sum!==null) facts.push((model.lowerBound?'Reported subtotal ≥ ':model.complete?'Reported total ':'Reported subtotal ')+amount(model.sum));
    if (model.peak) {
      const flags=model.peak.flags, status=selectedId==='usgs_streamflow'?SiteObservationChart.usgsStatus(flags):selectedId==='noaa_coops_water_level'?SiteObservationChart.waterStatus(series.key,flags):model.peak.preliminarySource?['preliminary NWS CF6 source']:[];
      const ties=model.peakRows.length;
      const peakTime=selectedId==='noaa_coops_water_level'?model.peak.time.replace('T',' ').replace(/(?:\.000)?Z$/,'')+' UTC':model.peak.time;
      const label=selectedId==='usgs_streamflow'?'Highest reported daily mean in this preview · ':'Highest ';
      facts.push(label+amount(model.peak.value)+' on '+peakTime+(status.length?' ('+status.join(', ')+')':'')+(ties>1?' · first of '+ties+' tied observations':''));
    }
    if (facts.length) block.append(p(facts.join(' · ')));
    const counts=[[model.missing?.length,'missing'],[model.traceCount,'trace'],[model.presumedZeroCount,'presumed zero'],[model.ambiguousRainCount,'H-flagged zero with unknown amount'],[model.failedCount,'QC flagged'],[model.multiDay.length,'multi-day totals'],[model.preliminarySourceCount,'preliminary NWS CF6 source'],[model.estimatedCount,'estimated'],[model.revisedCount,'revised'],[model.inferredCount,'inferred heights'],[model.numeric.filter(r=>r.provisional).length,selectedId==='noaa_coops_water_level'?'preliminary':'provisional']];
    const reported=counts.filter(([n])=>n>0).map(([n,label])=>n+' '+label);
    if (reported.length) block.append(p(reported.join(' · ')));
    if(selectedId==='usgs_streamflow'){
      const dates=SiteObservationChart.missingDailyDates(model);
      if(dates)block.append(p('Missing daily means on '+dates+'.'));
      block.append(p('Dates follow USGS daily labels. Daily means cannot establish an instantaneous flood peak.'));
    }
    const request=sample.requests?.at(-1)?.url;
    if (request && /^https:\/\//i.test(request)) block.append(link(request,'Provider request'));
    return block;
  }
  function exportScreeningBrief() {
    if (dirty || hazardFilter===null) return;
    const scoped = scopedResults(), selected = resultFor(selectedId), product = byId.get(selectedId);
    if (!selected || !product) return;
    const doc = document.implementation.createHTMLDocument('Site screening brief · '+siteLabel(query));
    doc.documentElement.lang='en';
    doc.head.prepend(node('meta',{charset:'utf-8'}),node('meta',{name:'viewport',content:'width=device-width,initial-scale=1'}));
    doc.head.append(node('style',{},`
      @page{size:auto;margin:15mm}*{box-sizing:border-box}body{max-width:46rem;margin:2rem auto;padding:0 1rem;color:#162d34;font:15px/1.45 system-ui,Arial,sans-serif;overflow-wrap:anywhere}
      h1{font-size:1.85rem;margin:.3rem 0}h2{font-size:1.1rem;margin:1.2rem 0 .3rem}p{margin:.3rem 0}a{color:#15554d}header{border-bottom:2px solid #315c59;padding-bottom:.7rem}table{width:100%;border-collapse:collapse}caption{text-align:left;margin:.4rem 0}td,th{padding:.32rem .4rem;border-bottom:1px solid #cad7d6;text-align:left;vertical-align:top}th{font-size:.85em}
      footer{border-top:1px solid #829894;margin-top:1rem;padding-top:.4rem;font-size:.85em}.print{float:right;padding:.4rem .7rem}a:focus,button:focus{outline:2px solid #2563eb}
      details{margin:.6rem 0}summary{font-weight:650}dl{margin:.6rem 0}dl>div{display:grid;grid-template-columns:minmax(8rem,30%) 1fr;gap:.6rem;padding:.2rem 0;border-bottom:1px solid #e4e9e8}dt{font-weight:600}dd{margin:0}.sc-source-links a{display:block}
      .reading-part{display:block;margin-top:.45em}.sc-provider-notes>div{break-inside:avoid;padding-block:.45rem}.sc-provider-notes dt{color:#15554d}
      h1,h2,h3{break-after:avoid}p,dd,li{text-wrap:pretty}li+li{margin-top:.4em}
      @media screen and (max-width:520px){dl>div{grid-template-columns:minmax(0,1fr);gap:.15rem;padding:.45rem 0}body{margin:1rem auto}}
      @media print{body{width:auto;max-width:none;margin:0;padding:0;font:10pt/1.3 Arial,sans-serif}h1{font-size:19pt}h2{font-size:12pt;margin:8pt 0 2pt}p{margin:2pt 0}td,th{padding:3pt}.print{display:none}a{color:inherit}header,table,tr,footer{break-inside:avoid}}`));
    const group = data.hazard_groups.find(g=>g.id===hazardFilter)?.label || 'All hazard groups';
    const source = query.areaSource, ranking=shortlistDetails(scoped),picks=ranking.ids,ids=[...picks],credits=boundaryCredits();
    const fits = scoped.filter(r=>r.status==='possible').length, outside = scoped.filter(r=>r.status==='excluded').length;
    const printButton = node('button',{type:'button',class:'print'},'Print / Save PDF');
    printButton.setAttribute('onclick','window.print()');
    doc.body.append(printButton,
      node('header',{},node('p',{},'Climate-Hazard Dataset Inventory ' + data.meta.revision),node('h1',{},'Site screening brief'),node('strong',{},siteLabel(query)),
        node('p',{},dateRange(query)+' · '+group)),node('h2',{},'Project extent'),node('p',{},footprintLabel()));
    if (query.mode==='area') {
      const attribution = source?.provider ? [source.provider,source.dataset,source.id,source.vintage].filter(Boolean).join(' · ') :
        source?.footprintVerified?'Verified named boundary footprint.':source?.kind==='project-link' ? 'User-supplied boundary and name. Attribution is unverified.' : 'Project-supplied geometry';
      doc.body.append(node('p',{},source?.url&&source.kind!=='project-link'?link(source.url,attribution):attribution));
      if(source?.processing && (source.kind==='user-upload'||source.operation||(['place','county','state'].includes(source.kind)&&source.processing.includes('Split provider rings'))))doc.body.append(node('p',{},source.processing));
      if (/^huc(2|4|6|8|10|12)$/.test(source?.kind || '')) doc.body.append(node('p',{},source.processing),
        node('p',{},'WBD geometry SHA-256 · '+(source.geometrySha256 || 'Unavailable')));
      if (source?.hucKind||source?.censusKind) doc.body.append(node('p',{},source.note));
      if(source?.kind==='global-basin'){
        doc.body.append(node('table',{'aria-label':'Global basin provenance'},node('tbody',{},SiteGlobalBasins.facts(source).map(([key,value])=>
          node('tr',{},node('th',{scope:'row'},key),node('td',{},key===creditLabel&&credits.includes(value)?'See boundary credit '+(credits.indexOf(value)+1)+' below.':String(value??'Unavailable')))))));
      }
    }
    if(measurementChoice()){
      const guidance=SiteShortlist.rainGuide(hazardFilter,measurementId);
      doc.body.append(node('h2',{},'Requested measurement'),p(measurementChoice()[1]),p(guidance?.lead||measurementChoice()[3]));
      if(guidance)doc.body.append(providerNotes(guidance.notes));
    }
    const showSelected=hasSelectedDataset(picks);
    if(showSelected&&measurementFitNote())doc.body.append(p(measurementFitNote()));
    if(showSelected&&measurementFacts().length)doc.body.append(node('dl',{},measurementFacts().map(([key,value])=>fact(key,value))));
    const inspected=showSelected&&catalogInspection(accessProfile(selectedId,query));
    if(inspected){
      const expected=inspectionFacts(inspected);
      const recorded=keptResults.some(item=>{
        if(item.productId!==selectedId||item.edition!==product.version||!item.sources.includes(inspected.source))return false;
        const historical=Object.fromEntries(item.facts);
        return expected.every(([key,value])=>historical[key]===value);
      });
      if(!recorded)doc.body.append(node('p',{},node('strong',{},'Current catalog guidance · earlier inspection · '+inspected.level+'. '),
        [inspected.scope,inspected.flagPolicy].filter(Boolean).join(' ')+' ',link(inspected.source,(inspected.sourceLabel||'Sample source')+' · '+inspected.checkedAt)));
    }
    const observation=showSelected&&briefStation();
    if (observation) doc.body.append(observation);
    const weather=evidenceFor('ghcn_daily')?.coverage;
    if(weather?.emptyDirectory&&!(observation&&selectedId==='ghcn_daily'))doc.body.append(emptyGhcnBrief(weather));
    if(keptResults.length){
      doc.body.append(node('h2',{},'Kept historical results'),p('Each entry describes the scope and source recorded when it was kept.'));
      const lineage=lineageSection(true);
      if(lineage)doc.body.append(lineage);
      for(const item of keptResults){const details=keptDetails(item,credits);details.open=true;doc.body.append(details);}
      doc.body.append(...renderCredits(credits,true));
    }
    const screenedIds=new Set(scoped.map(r=>r.productId));
    const historicalOnly=new Set(keptResults.filter(item=>!screenedIds.has(item.productId)).map(item=>item.productId)).size;
    const csvScope='The screening CSV includes all '+scoped.length+' screened datasets'+(historicalOnly?' and '+historicalOnly+' additional '+(historicalOnly===1?'row':'rows')+' for previously kept results':'')+'.';
    doc.body.append(node('h2',{},'Screening results'),node('p',{},screeningScope(scoped)+'. '+fits+' potential fits, '+(scoped.length-fits-outside)+' requiring follow-up, '+outside+' outside documented dates or area.'),
      node('table',{},node('caption',{},'Shortlist · '+shortlistDescription(ranking,measurementChoice())+'. '+csvScope),node('thead',{},node('tr',{},node('th',{},'Dataset and provider documentation'),node('th',{},'Catalog finding'))),
        node('tbody',{},!ids.length ? node('tr',{},node('td',{colspan:'2'},'No starting-point datasets identified for '+(measurementChoice()?.[1]||group)+' at this location and period. See the full screening CSV for individual findings.')) : ids.map(id=>{
          const v=byId.get(id), r=resultFor(id);
          const findings=[r.label,...spatialFindings(r),...(r.resolutionChecks||[]).map(c=>c.label).filter(label=>label!==r.label),...(r.temporalQualifications||[]),evidenceFor(id)?.label].filter(Boolean);
          return node('tr',{},node('td',{},link(v.documentation_url,v.product_name),node('br'),v.provider),node('td',{},findings.join(' · ')));
        }))));
    if(showSelected)doc.body.append(
      node('h2',{},'Selected dataset'),node('p',{},link(product.documentation_url,product.product_name)),...(!observation?[node('p',{},selected.reasons?.[0]||selected.label)]:[]),
      ...(!ids.includes(selectedId) ? [...spatialFindings(selected),...(selected.temporalQualifications||[])].filter(text=>observation||text!==selected.reasons?.[0]) : []).map(text=>node('p',{},text)),
      node('p',{},node('b',{},'Spatial support. '),product.spatial_support),node('p',{},node('b',{},'Time support. '),product.temporal_support),
      ...(selected.resolutionChecks||[]).filter(c=>c.detail!==selected.reasons?.[0]).map(c=>node('p',{},node('b',{},c.label+'. '),c.detail)),
      node('p',{},node('b',{},'Interpretation. '),product.limitations?.[0]||product.non_uses?.[0]||product.dependence_notes),node('p',{},link(product.access_url,'Open selected provider archive')));
    const reuse=data.meta.reuse;
    doc.body.append(
      node('h2',{},'Use in a project'),node('p',{},'Catalog screening compares the submitted dates and footprint with documented coverage. Check observations or valid cells, units, quality flags and representativeness at the project scale before drawing a site conclusion.'),
      node('h2',{},'Attribution and reuse'),node('p',{},'Original catalog prose by ',link(reuse.source,reuse.credit),'. ',link(reuse.originalCatalogProse.url,reuse.originalCatalogProse.license),'. '+reuse.originalCatalogProse.conditions),
      node('p',{},'Original code · ',link(reuse.originalCode.url,reuse.originalCode.license),'. '+reuse.thirdParty),
      node('footer',{},'Catalog snapshot '+buildIdentity.catalogSnapshotDate+' · '+buildIdentity.id+' · Generated '+new Date().toISOString().slice(0,10)+' UTC'));
    download('<!doctype html>\n'+doc.documentElement.outerHTML,'text/html;charset=utf-8','site-screen-brief_'+query.start+'_'+query.end+'.html');
  }
  function exportSummary() {
    if (dirty || hazardFilter === null) return;
    const scoped = scopedResults(), ids = new Set(scoped.flatMap(r => [...byId.get(r.productId).evidence_ids, ...(rules[r.productId]?.evidence_ids || [])]));
    const picks=shortlistIds(scoped),selected=hasSelectedDataset(picks);
    download(JSON.stringify({tool: 'Climate-Hazard Dataset Inventory ' + data.meta.revision, exportedAt: new Date().toISOString(),
      catalogRevision: data.meta.revision, inventoryBuild:buildIdentity, screeningMetadata, hazardGroup: hazardFilter || 'all', screeningRules: Object.fromEntries(scoped.map(r => [r.productId, rules[r.productId]])), referencedSources: hazardFilter === '' ? data.sources : Object.fromEntries([...ids].filter(id => data.sources[id]).map(id => [id, data.sources[id]])), query, candidateSearch:selected?candidateSnapshot():null,
      reuse:data.meta.reuse,...keptExport(),...(measurementId?{measurement:{id:measurementId,label:measurementChoice()[1],guidance:measurementChoice()[3],selectedFacts:selected?measurementFacts():[]}}:{}),shortlist:[...picks],availability:Object.fromEntries(scoped.filter(r=>evidenceFor(r.productId)).map(r=>[r.productId,evidenceFor(r.productId)])),
      selectedProductId:selected?selectedId:null, speiWindow:selected?projectState().speiWindow:undefined,
      measurementFit:selected?measurementFitNote()||null:null,selectedStationId:selected&&selectedStationId||null, observationPreview:selected&&sample?{source:savedLabel?'saved':'retrieved',selectedSeries:sample.series?.[activeSeries]?.key||null,result:sample}:null,
      scope: screeningScope(scoped)+'. Date and area matches require separate checks of site observations and scientific suitability. The export includes every screened record regardless of display filters.', records: scoped.map(result => ({...result, productName: byId.get(result.productId).product_name, accessUrl: byId.get(result.productId).access_url, evidenceIds: (rules[result.productId] || {}).evidence_ids || byId.get(result.productId).evidence_ids}))}, null, 2) + '\n', 'application/json', 'site-screen_' + query.start + '_' + query.end + '.json');
  }
  window.SiteCheck = {
    show() {host.hidden = false; mapApi?.setVisible(mapTools.open); renderPanel(); requestAnimationFrame(() => {mapApi?.invalidate(); mapApi?.fit();});},
    hide() {host.hidden = true; screeningController?.abort(); mapApi?.setVisible(false); if (['discovery', 'coops-preflight'].includes(loadingKind)) controller?.abort(); else cancelPending(); accessController?.abort(); cancelAreaLookup(); mapApi?.cancelDrawing();},
    selectProduct(id) {if (!byId.has(id)) return; includeProduct(id); clearFilters(); selectProduct(id); host.hidden = false; mapApi?.setVisible(mapTools.open); requestAnimationFrame(() => {mapApi?.invalidate(); mapApi?.fit(); reveal(panel);});}
  };
  restoringProject=true;setQuery(query,'initial');restoringProject=false;loadRecent();
  window.addEventListener('hashchange',restoreHash);
  // The routing script that shows Site check comes after this one in the local page.
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>restoreHash(),{once:true});
  else restoreHash();
})();
