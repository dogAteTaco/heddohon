/**
 * Listening together: a host plays, and anyone with the link hears the same
 * track at the same moment, without an account.
 *
 * A party belongs to one signed-in browser session. The host's browser reports
 * what it plays (`report`), and each listener's page holds a server-sent
 * events stream (`listen`) carrying that, the listener count and reactions. A
 * listener's audio comes through the party's link and is only the track the
 * party is on (`routes/together`).
 *
 * A listener signed in on the host's music server can join as a member
 * (`join`), is shown by name and adds tracks to the host's queue. The host's
 * player holds the queue and its order. An addition is kept here until the
 * host's browser has taken it (`admit`, `enqueue`), and that browser reports
 * what is up next (`reportQueue`), which everyone is shown.
 *
 * All of it is in this process's memory, like the remote-control registry: a
 * restart ends every party, and `HEDDOHON_REMOTE_CONTROL` off turns this off
 * too. The link's token is held with the party, so the host can show the link
 * again, and is looked up by its digest.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { shareDigest } from './crypto';
import type { AuthenticatedSession } from './auth';
import { config } from './config';
import { log } from './log';
import { getProfile } from './listening';
import { addressBucket, perVisitorAddress } from './ratelimit';
import type { Song } from '#lib/types.ts';

/** The longest a party lasts. It also ends with the host's session. */
const PARTY_TTL_MS = 12 * 60 * 60 * 1000;
/** Listeners without an account one party takes. */
const MAX_LISTENERS = 50;
/**
 * Streams one account, or one visitor's address without an account, may hold
 * open in a party: a phone, a laptop and a television, and one to spare.
 */
const MAX_STREAMS_PER_SOURCE = 4;
/** Parties held at once across the process. */
const MAX_PARTIES = 200;
/** One reaction a second per listener. */
const REACTION_GAP_MS = 1000;
/** The reactions a listener can send; nothing else is relayed. */
export const REACTIONS = ['🔥', '❤️', '👏', '😂', '🎉'] as const;
/** One addition every 2 seconds per member, counted whether or not the track is accepted. */
const ADD_GAP_MS = 2000;
/** Additions of one member waiting in the queue, and of the whole party. */
const MAX_ADDED_PER_MEMBER = 50;
const MAX_ADDED = 500;
/** How much of what is up next the host reports, the cap of a saved queue. */
export const MAX_UPCOMING = 1000;
/** How much of it the listeners are sent. */
export const QUEUE_SHOWN = 50;

/** What the host is playing, as the listeners are told it. */
export interface PartyState {
	songId: string;
	title: string;
	artist: string | null;
	album: string | null;
	coverArt: string | null;
	/** Seconds. */
	duration: number;
	/** Seconds, as of `at`. */
	position: number;
	playing: boolean;
	/** For the links on the page to the artist and the album in the host's library. */
	artistId?: string | null;
	albumId?: string | null;
	/** Epoch millis the report arrived, set here. */
	at: number;
}

/** A member as the party sees it: an id made for this party, and the account's name. */
export interface MemberView {
	id: string;
	name: string;
	/** A visitor without an account on the host's server, who gave this name when joining. */
	guest?: boolean;
}

/**
 * What the host lets the people with the link do. `listen`: they hear what
 * plays, see what is up next and react, and nothing is added. `add`: members
 * and guests may look through the host's catalog, add, reorder and skip.
 */
export type PartyAccessMode = 'listen' | 'add';
export const ACCESS_MODES: readonly PartyAccessMode[] = ['listen', 'add'];

/** One track of what is up next, as everyone in the party is shown it. */
export interface QueueRow {
	/** The addition's id, or null for a track the host queued. */
	entry: string | null;
	songId: string;
	title: string;
	artist: string | null;
	album?: string | null;
	artistId?: string | null;
	albumId?: string | null;
	coverArt?: string | null;
	duration?: number;
	by: MemberView | null;
}

/** One track of the host's upcoming queue, as its browser reports it. */
export interface UpcomingReport {
	songId: string;
	title: string;
	artist: string | null;
	album?: string | null;
	artistId?: string | null;
	albumId?: string | null;
	coverArt?: string | null;
	duration?: number;
}

/** An addition as the host's browser is sent it, to put in its queue. */
export interface AdditionEvent {
	seq: number;
	entry: string;
	song: Song;
	by: MemberView;
}

export type PartyControl =
	| { action: 'skip'; songId: string; queue: string[] }
	| { action: 'move'; songId: string; queue: string[]; from: number; to: number }
	| { action: 'play'; songId: string; queue: string[] }
	| { action: 'pause'; songId: string; queue: string[] };

export type ControlResult = 'ok' | 'unknown' | 'not_member' | 'closed' | 'stale' | 'unavailable' | 'busy';

const pendingControls = new Map<string, { party: Party; finish: (result: ControlResult) => void }>();

interface Listener {
	/** Known to this listener's own page alone: it is what `react` and `join` take. */
	id: string;
	/** What everyone in the party is shown as the sender of a reaction. */
	tag: string;
	/**
	 * Who it counts against: `account:<id>` signed in, `address:<bucket>`
	 * without an account where the address tells visitors apart, otherwise null.
	 */
	source: string | null;
	/** The address the stream came from, as `getClientAddress()` gave it. */
	address: string;
	send(event: string, data: unknown): void;
	/** Ends the stream from this side. */
	close(): void;
	lastReaction: number;
	/** The host's own browser, which is sent the additions. */
	host: boolean;
	/** The account signed in where the stream was opened, if any. */
	account: string | null;
	/** The account this stream joined as, and the session it did so with. */
	member: string | null;
	session: string | null;
}

interface Member extends MemberView {
	/** The account's id, or `guest:` and the digest of a guest's key. */
	accountId: string;
	lastAdd: number;
	/** A guest's look-ups in the host's library: the window's start and how many it has held. */
	browsing: { since: number; count: number };
}

interface Addition {
	id: string;
	/** Its place in the order of additions; the host's browser reports the highest it has taken. */
	seq: number;
	song: Song;
	by: Member;
	/** Its member took it back while the host's browser held it. */
	withdrawn: boolean;
}

interface Party {
	id: string;
	token: string;
	digest: string;
	accountId: string;
	hostName: string;
	/** The host's session; see `sessionHandle`. */
	session: string;
	backend: AuthenticatedSession['account']['backend'];
	createdAt: number;
	expiresAt: number;
	state: PartyState | null;
	listeners: Map<string, Listener>;
	/** By account id. */
	members: Map<string, Member>;
	/** Accounts the host removed, refused for the rest of the party. */
	removed: Set<string>;
	/** Additions the host's queue has not played or dropped yet, oldest first. */
	additions: Addition[];
	seq: number;
	/** The highest `seq` the host's browser has put in its queue. */
	applied: number;
	/** The host's last report of what is up next, cut to `QUEUE_SHOWN`, and its full length. */
	upcoming: QueueRow[];
	upcomingTotal: number;
	access: PartyAccessMode;
}

const byDigest = new Map<string, Party>();
const bySession = new Map<string, Party>();

/** Whether this deployment offers listening together. */
export function togetherEnabled(): boolean {
	const cfg = config();
	return cfg.sharing && cfg.remoteControl;
}

/**
 * Whether a visitor without an account on the host's music server can join
 * under a name and look through the host's library (`HEDDOHON_TOGETHER_GUESTS`,
 * off by default). Off, the guest and library routes answer 404 and such a
 * visitor listens, as before guests.
 */
export function guestsEnabled(): boolean {
	return togetherEnabled() && config().togetherGuests;
}

function live(party: Party | undefined): Party | null {
	if (!party) return null;
	if (Date.now() >= party.expiresAt) {
		end(party);
		return null;
	}
	return party;
}

function behind(token: string): Party | null {
	if (!token || token.length > 384) return null;
	return live(byDigest.get(shareDigest(`jam:${token}`)));
}

function end(party: Party): void {
	byDigest.delete(party.digest);
	if (bySession.get(party.session) === party) bySession.delete(party.session);
	for (const listener of party.listeners.values()) listener.send('ended', {});
	party.listeners.clear();
}

function broadcast(party: Party, event: string, data: unknown): void {
	for (const listener of party.listeners.values()) listener.send(event, data);
}

function toHost(party: Party, event: string, data: unknown): void {
	for (const listener of party.listeners.values()) if (listener.host) listener.send(event, data);
}

function announceCount(party: Party): void {
	broadcast(party, 'listeners', { count: party.listeners.size });
}

/** The members whose page is open, for the host. */
function membersHere(party: Party): MemberView[] {
	const here = new Set<string>();
	for (const listener of party.listeners.values()) if (listener.member) here.add(listener.member);
	return [...here].flatMap((accountId) => {
		const member = party.members.get(accountId);
		return member ? [{ id: member.id, name: member.name, ...(member.guest ? { guest: true } : {}) }] : [];
	});
}

function announceMembers(party: Party): void {
	toHost(party, 'members', { members: membersHere(party) });
}

const rowOf = (addition: Addition): QueueRow => ({
	entry: addition.id,
	songId: addition.song.id,
	title: addition.song.title,
	artist: addition.song.artist,
	album: addition.song.album,
	artistId: addition.song.artistId,
	albumId: addition.song.albumId,
	coverArt: addition.song.coverArt,
	duration: addition.song.duration,
	by: { id: addition.by.id, name: addition.by.name }
});

/**
 * What is up next, for everyone: the host's last report, with the additions
 * its browser has not taken yet placed after the additions that lead the
 * queue, where it will put them.
 */
function queueView(party: Party): { queue: QueueRow[]; total: number } {
	const waiting = party.additions.filter((addition) => addition.seq > party.applied);
	let lead = 0;
	while (party.upcoming[lead]?.by) lead += 1;
	const queue = [...party.upcoming.slice(0, lead), ...waiting.map(rowOf), ...party.upcoming.slice(lead)];
	return { queue: queue.slice(0, QUEUE_SHOWN), total: party.upcomingTotal + waiting.length };
}

function announceQueue(party: Party): void {
	broadcast(party, 'queue', queueView(party));
}

const eventOf = (addition: Addition): AdditionEvent => ({
	seq: addition.seq,
	entry: addition.id,
	song: addition.song,
	by: { id: addition.by.id, name: addition.by.name }
});

export interface PartyView {
	id: string;
	url: string;
	expiresAt: number;
	listeners: number;
	access: PartyAccessMode;
	/** Whether visitors without an account can join as guests (`guestsEnabled`), for the dialog's wording. */
	guests: boolean;
}

function view(party: Party): PartyView {
	return {
		id: party.id,
		url: `/together/${encodeURIComponent(party.token)}`,
		expiresAt: party.expiresAt,
		listeners: party.listeners.size,
		access: party.access,
		guests: guestsEnabled()
	};
}

/** The party this session hosts, if any. */
export function hostedBy(session: AuthenticatedSession): PartyView | null {
	const party = live(bySession.get(session.handle));
	return party ? view(party) : null;
}

/** Give `dog` a stable username-based link; everyone else keeps a random share token. */
function partyToken(session: AuthenticatedSession): string {
	const username = session.account.username.trim().toLowerCase();
	return username === 'dog'
		? `${session.account.backend}-${username}`
		: randomBytes(24).toString('base64url');
}

/** Starts a party for this session, or returns the one it already hosts. Null when the process holds too many. */
export function startParty(session: AuthenticatedSession): PartyView | null {
	const existing = hostedBy(session);
	if (existing) return existing;
	if (byDigest.size >= MAX_PARTIES) return null;
	const token = partyToken(session);
	const party: Party = {
		id: randomUUID(),
		token,
		digest: shareDigest(`jam:${token}`),
		accountId: session.account.id,
		hostName: session.account.username,
		session: session.handle,
		backend: session.account.backend,
		createdAt: Date.now(),
		expiresAt: Math.min(Date.now() + PARTY_TTL_MS, session.expiresAt),
		state: null,
		listeners: new Map(),
		members: new Map(),
		removed: new Set(),
		additions: [],
		seq: 0,
		applied: 0,
		upcoming: [],
		upcomingTotal: 0,
		// New parties let members add tracks; the host can switch to listen-only.
		access: 'add'
	};
	byDigest.set(party.digest, party);
	bySession.set(party.session, party);
	return view(party);
}

/** Ends the party this session hosts. */
export function endParty(session: AuthenticatedSession): boolean {
	const party = bySession.get(session.handle);
	if (!party) return false;
	end(party);
	return true;
}

/**
 * Ends every party these sessions host. A member whose session ends stays as
 * a listener: the name leaves the host's list, and adding needs the session.
 */
export function endPartiesOf(handles: string[]): void {
	for (const handle of handles) {
		const party = bySession.get(handle);
		if (party) end(party);
	}
	const ended = new Set(handles);
	for (const party of byDigest.values()) {
		let changed = false;
		for (const listener of party.listeners.values()) {
			if (!listener.session || !ended.has(listener.session)) continue;
			listener.member = null;
			listener.session = null;
			changed = true;
		}
		if (changed) announceMembers(party);
	}
}

/** Records what the host plays, and tells the listeners. False without a party. */
export function report(session: AuthenticatedSession, state: Omit<PartyState, 'at'> | null): boolean {
	const party = live(bySession.get(session.handle));
	if (!party) return false;
	party.state = state ? { ...state, at: Date.now() } : null;
	broadcast(party, 'state', { now: Date.now(), state: party.state });
	return true;
}

/**
 * Records what is up next in the host's queue, and tells everyone. `applied`
 * is the highest addition its browser has put in the queue.
 *
 * Additions are matched to the report by song id, each once and in the order
 * made, so a queue restored from its ids after a reload keeps who added what.
 * A taken addition missing from the report was played or removed, and is let
 * go. Returns, for each reported track, which addition it is. Null without a
 * party.
 */
export function reportQueue(
	session: AuthenticatedSession,
	applied: number,
	upcoming: UpcomingReport[]
): ({ entry: string; name: string } | null)[] | null {
	const party = live(bySession.get(session.handle));
	if (!party) return null;
	party.applied = Math.max(party.applied, Math.min(applied, party.seq));
	const taken = new Map<string, Addition[]>();
	for (const addition of party.additions) {
		if (addition.seq > party.applied) continue;
		const same = taken.get(addition.song.id);
		if (same) same.push(addition);
		else taken.set(addition.song.id, [addition]);
	}
	const found = upcoming.map((track) => taken.get(track.songId)?.shift() ?? null);
	const kept = new Set(found);
	party.additions = party.additions.filter((addition) => addition.seq > party.applied || kept.has(addition));
	party.upcoming = upcoming.slice(0, QUEUE_SHOWN).map((track, i) => {
		const addition = found[i];
		return addition
			? rowOf(addition)
			: {
					entry: null,
					songId: track.songId,
					title: track.title,
					artist: track.artist,
					album: track.album,
					artistId: track.artistId,
					albumId: track.albumId,
					coverArt: track.coverArt,
					duration: track.duration,
					by: null
				};
	});
	party.upcomingTotal = upcoming.length;
	announceQueue(party);
	return found.map((addition) => (addition ? { entry: addition.id, name: addition.by.name } : null));
}

/**
 * Who a request is to a party.
 *
 * A `member` may join: an account on the host's music server, where the track
 * ids are the host's too. An account on a deployment's other server is a
 * `listener`, like a visitor without one. `removed` was removed by the host.
 */
type Standing = 'host' | 'member' | 'listener' | 'removed';

function standing(party: Party, viewer: AuthenticatedSession | null): Standing {
	if (!viewer) return 'listener';
	// Before `removed`: the host's account can join from another browser and be
	// removed there, which leaves the hosting session as it was.
	if (viewer.account.id === party.accountId && viewer.handle === party.session) return 'host';
	if (party.removed.has(viewer.account.id)) return 'removed';
	return viewer.account.backend === party.backend ? 'member' : 'listener';
}

/** What a listener's request may know of the party behind a token. */
export interface PartyAccess {
	accountId: string;
	session: string;
	backend: Party['backend'];
	state: PartyState | null;
	expiresAt: number;
	standing: Exclude<Standing, 'removed'>;
	/** What is up next, as the page starts with it. */
	queue: QueueRow[];
	queueTotal: number;
	access: PartyAccessMode;
}

export interface PartyModeView {
	url: string;
	state: PartyState | null;
	queue: QueueRow[];
	queueTotal: number;
	access: PartyAccessMode;
}

/** A live party visible to an account on the same music backend. */
export interface LivePartyView {
	url: string;
	hostName: string;
	listeners: number;
}

function joinableParties(viewer: AuthenticatedSession): Party[] {
	const parties: Party[] = [];
	for (const candidate of byDigest.values()) {
		const party = live(candidate);
		if (
			!party ||
			party.backend !== viewer.account.backend ||
			party.accountId === viewer.account.id ||
			party.removed.has(viewer.account.id)
		) {
			continue;
		}
		parties.push(party);
	}
	return parties.sort((a, b) => a.hostName.localeCompare(b.hostName));
}

function livePartyView(party: Party): LivePartyView {
	return {
		url: `/together/${encodeURIComponent(party.token)}`,
		hostName: party.hostName,
		listeners: party.listeners.size
	};
}

/** Live parties the account may join, without exposing host session details. */
export function livePartiesFor(viewer: AuthenticatedSession): LivePartyView[] {
	return joinableParties(viewer).map(livePartyView);
}

/** Associate joinable parties with public, shown listener profiles. */
export async function livePartiesWithHandlesFor(viewer: AuthenticatedSession): Promise<(LivePartyView & { hostHandle: string | null })[]> {
	return Promise.all(joinableParties(viewer).map(async (party) => {
		const profile = await getProfile(party.accountId);
		return { ...livePartyView(party), hostHandle: profile.shown ? profile.handle : null };
	}));
}

/** The signed-in member's active party, for the normal app shell. */
export function memberParty(token: string, viewer: AuthenticatedSession): PartyModeView | null {
	const party = behind(token);
	if (!party || !memberOf(party, viewer)) return null;
	const { queue, total } = queueView(party);
	return {
		url: `/together/${encodeURIComponent(party.token)}`,
		state: party.state,
		queue,
		queueTotal: total,
		access: party.access
	};
}

/**
 * The party behind a link. Null for one that has ended or never existed, and
 * for an account the host removed.
 */
export function partyFor(token: string, viewer: AuthenticatedSession | null): PartyAccess | null {
	const party = behind(token);
	if (!party) return null;
	const as = standing(party, viewer);
	if (as === 'removed') return null;
	const { queue, total } = queueView(party);
	return {
		accountId: party.accountId,
		session: party.session,
		backend: party.backend,
		state: party.state,
		expiresAt: party.expiresAt,
		standing: as,
		queue,
		queueTotal: total,
		access: party.access
	};
}

/** Whether the host removed this account from the party behind a link. */
export function removedFrom(token: string, viewer: AuthenticatedSession | null): boolean {
	const party = behind(token);
	return !!party && !!viewer && party.removed.has(viewer.account.id);
}

/**
 * Whether a stream may open, and who it counts against. The host's own
 * browser is always let in. A signed-in account holds up to
 * `MAX_STREAMS_PER_SOURCE` and is not counted in `MAX_LISTENERS`, which is for
 * visitors without an account, each address holding up to
 * `MAX_STREAMS_PER_SOURCE` of them where it tells one visitor from another.
 *
 * The cap was once checked before anything about the viewer: one visitor with
 * the link held 50 streams open, and every listener, member and the host's
 * own browser after its next reload was refused until the party ended.
 *
 * The address is only as good as the deployment's: without `ADDRESS_HEADER`,
 * `getClientAddress()` behind a proxy is the proxy's for every visitor. A
 * loopback or private address is not counted (`perVisitorAddress`): it is
 * usually a proxy on the same host or network, and counted it would let four
 * visitors into every party. A public address is counted even when the
 * request names another in a forwarding header, which anyone can send
 * (`visitorAddress`); behind a public proxy left unconfigured that shares four
 * among every visitor, and the log says what to set. The host and the
 * accounts get in either way.
 */
function admission(
	party: Party,
	as: Exclude<Standing, 'removed'>,
	viewer: AuthenticatedSession | null,
	address: string
): { source: string | null } | null {
	if (as === 'host') return { source: null };
	const holding = (source: string) => [...party.listeners.values()].filter((listener) => listener.source === source).length;
	if (viewer) {
		const source = `account:${viewer.account.id}`;
		return holding(source) < MAX_STREAMS_PER_SOURCE ? { source } : null;
	}
	const anonymous = [...party.listeners.values()].filter((listener) => !listener.account && !listener.host);
	if (anonymous.length >= MAX_LISTENERS) return null;
	if (!perVisitorAddress(address)) {
		warnOneAddress(anonymous, address);
		return { source: null };
	}
	const source = `address:${addressBucket(address)}`;
	return holding(source) < MAX_STREAMS_PER_SOURCE ? { source } : null;
}

let warnedOneAddress = false;

/**
 * Says once in the log when every visitor of a party arrives from one address
 * that is not counted: a sign that the deployment is behind a proxy that
 * adapter-node was not told about, so the per-address count is off.
 */
function warnOneAddress(anonymous: Listener[], address: string) {
	if (warnedOneAddress || anonymous.length < MAX_STREAMS_PER_SOURCE) return;
	if (!anonymous.every((listener) => listener.address === address)) return;
	warnedOneAddress = true;
	log.warn('together-one-address', {
		detail:
			'Every listen-together visitor arrives from one address, so streams are not counted per visitor. Behind a proxy, set ADDRESS_HEADER (and XFF_DEPTH) to the header it overwrites.'
	});
}

/**
 * Adds a listener's stream to the party behind a token. Null when there is no
 * such party, it is full for this viewer (see `admission`), or the host
 * removed the account. The listener is sent its id, what plays, what is up
 * next and the count. The host's browser is also sent who is here and which
 * additions it has yet to take or drop.
 */
export function listen(
	token: string,
	viewer: AuthenticatedSession | null,
	address: string,
	send: (event: string, data: unknown) => void,
	close: () => void
): { id: string; leave(): void } | null {
	const party = behind(token);
	if (!party) return null;
	const as = standing(party, viewer);
	if (as === 'removed') return null;
	const admitted = admission(party, as, viewer, address);
	if (!admitted) return null;
	const listener: Listener = {
		id: randomUUID(),
		tag: randomUUID(),
		source: admitted.source,
		address,
		send,
		close,
		lastReaction: 0,
		host: as === 'host',
		account: viewer?.account.id ?? null,
		member: null,
		session: null
	};
	party.listeners.set(listener.id, listener);
	send('hello', { id: listener.id, tag: listener.tag });
	send('state', { now: Date.now(), state: party.state });
	send('queue', queueView(party));
	send('access', { access: party.access });
	if (listener.host) {
		send('host', {
			applied: party.applied,
			waiting: party.additions.filter((addition) => addition.seq > party.applied).map(eventOf),
			withdrawn: party.additions.filter((addition) => addition.withdrawn).map((addition) => addition.id)
		});
		send('members', { members: membersHere(party) });
	}
	announceCount(party);
	return {
		id: listener.id,
		leave() {
			if (!party.listeners.delete(listener.id)) return;
			announceCount(party);
			if (listener.member) announceMembers(party);
		}
	};
}

/**
 * Relays a listener's reaction to everyone in the party. `unknown` for a
 * listener not in it, `limited` for a second reaction inside a second.
 *
 * The id is the listener's own, sent to its page alone; the party is shown
 * the tag. The id was once the sender everyone was shown, and anyone could
 * then react as another listener and spend that listener's second.
 */
export function react(token: string, listenerId: string, emoji: string): 'ok' | 'unknown' | 'limited' {
	const party = behind(token);
	const listener = party?.listeners.get(listenerId);
	if (!party || !listener) return 'unknown';
	const now = Date.now();
	if (now - listener.lastReaction < REACTION_GAP_MS) return 'limited';
	listener.lastReaction = now;
	broadcast(party, 'reaction', { emoji, from: listener.tag });
	return 'ok';
}

/**
 * Makes a listener's stream a member's: the account is shown to the host by
 * name and may add to the queue. `unknown` without such a stream, `refused`
 * for an account that may not be a member.
 *
 * The stream must be one the account opened. Listener ids once went to
 * everyone with a reaction, and joining by id alone let a member put their name on a
 * stranger's stream, which counted as the member being here and stayed open
 * when the host removed them.
 */
export function join(token: string, listenerId: string, viewer: AuthenticatedSession): MemberView | 'unknown' | 'refused' {
	const party = behind(token);
	const listener = party?.listeners.get(listenerId);
	if (!party || !listener || listener.account !== viewer.account.id) return 'unknown';
	if (standing(party, viewer) !== 'member') return 'refused';
	let member = party.members.get(viewer.account.id);
	if (!member) {
		member = { id: randomUUID(), accountId: viewer.account.id, name: viewer.account.username, lastAdd: 0, browsing: { since: 0, count: 0 } };
		party.members.set(member.accountId, member);
	}
	listener.member = member.accountId;
	listener.session = viewer.handle;
	announceMembers(party);
	return { id: member.id, name: member.name };
}

/** The party this account is a member of with a page open, for adding from the app. */
export function joinedBy(viewer: AuthenticatedSession): { url: string } | null {
	for (const candidate of byDigest.values()) {
		const party = live(candidate);
		if (!party?.members.has(viewer.account.id)) continue;
		for (const listener of party.listeners.values()) {
			if (listener.member === viewer.account.id) return { url: `/together/${encodeURIComponent(party.token)}` };
		}
	}
	return null;
}

/** The viewer's membership of the party, if it may add to it. */
function memberOf(party: Party, viewer: AuthenticatedSession): Member | undefined {
	return standing(party, viewer) === 'member' ? party.members.get(viewer.account.id) : undefined;
}

/** Ask the host to apply a control only against the queue the participant saw. */
export async function control(
	token: string,
	viewer: AuthenticatedSession | null,
	key: string | null,
	command: PartyControl
): Promise<ControlResult> {
	const party = behind(token);
	if (!party) return 'unknown';
	const member = (viewer && memberOf(party, viewer)) || (guestsEnabled() && guestOf(party, key));
	if (!member || !memberIsListening(party, member.accountId)) return 'not_member';
	if (party.access !== 'add') return 'closed';
	const host = [...party.listeners.values()].find((listener) => listener.host);
	if (!host) return 'unavailable';
	if ([...pendingControls.values()].some((pending) => pending.party === party)) return 'busy';
	const shown = queueView(party);
	if (
		party.state?.songId !== command.songId ||
		party.additions.some((addition) => addition.seq > party.applied) ||
		shown.queue.length !== command.queue.length ||
		shown.queue.some((row, i) => row.songId !== command.queue[i])
	) return 'stale';
	const id = randomUUID();
	return new Promise((resolve) => {
		const timer = setTimeout(() => finish('unavailable'), 5000);
		const finish = (result: ControlResult) => {
			clearTimeout(timer);
			pendingControls.delete(id);
			resolve(result);
		};
		pendingControls.set(id, { party, finish });
		host.send('control', { id, command });
	});
}

/** Complete only a request sent to this hosting session. */
export function completeControl(session: AuthenticatedSession, id: string, applied: boolean): boolean {
	const pending = pendingControls.get(id);
	if (!pending || live(bySession.get(session.handle)) !== pending.party) return false;
	pending.finish(applied ? 'ok' : 'stale');
	return true;
}

/** `closed`: the host lets the party listen and nothing more. */
export type AddRefusal = 'unknown' | 'not_member' | 'closed' | 'limited' | 'member_full' | 'party_full';

function room(party: Party, member: Member): AddRefusal | null {
	if (party.additions.length >= MAX_ADDED) return 'party_full';
	if (party.additions.filter((addition) => addition.by === member).length >= MAX_ADDED_PER_MEMBER) return 'member_full';
	return null;
}

/**
 * Whether this account may add a track now, checked before the track is looked
 * up on the music server. The attempt counts against the member's one per 2
 * seconds whether or not the track is accepted. Returns the host's account and
 * session, for the lookup.
 */
export function admit(token: string, viewer: AuthenticatedSession): { accountId: string; session: string } | AddRefusal {
	const party = behind(token);
	if (!party) return 'unknown';
	const member = memberOf(party, viewer);
	if (!member) return 'not_member';
	return admitMember(party, member);
}

function admitMember(party: Party, member: Member): { accountId: string; session: string } | AddRefusal {
	if (party.access !== 'add') return 'closed';
	const now = Date.now();
	if (now - member.lastAdd < ADD_GAP_MS) return 'limited';
	member.lastAdd = now;
	return room(party, member) ?? { accountId: party.accountId, session: party.session };
}

/**
 * Adds a track `admit` let through, as the host's account reads it, and sends
 * it to the host's browser. The party is checked again: it can have ended,
 * filled or lost the member during the lookup.
 */
export function enqueue(token: string, viewer: AuthenticatedSession, song: Song): { entry: string } | AddRefusal {
	const party = behind(token);
	if (!party) return 'unknown';
	const member = memberOf(party, viewer);
	if (!member) return 'not_member';
	return enqueueFor(party, member, song);
}

/** Adds one bounded batch from a member after one admission check. */
export function enqueueMany(token: string, viewer: AuthenticatedSession, songs: Song[]): { entries: string[] } | AddRefusal {
	const party = behind(token);
	if (!party) return 'unknown';
	const member = memberOf(party, viewer);
	if (!member) return 'not_member';
	return enqueueManyFor(party, member, songs);
}

function enqueueFor(party: Party, member: Member, song: Song): { entry: string } | AddRefusal {
	if (party.access !== 'add') return 'closed';
	const full = room(party, member);
	if (full) return full;
	const addition: Addition = { id: randomUUID(), seq: ++party.seq, song, by: member, withdrawn: false };
	party.additions.push(addition);
	toHost(party, 'add', eventOf(addition));
	announceQueue(party);
	return { entry: addition.id };
}

function enqueueManyFor(party: Party, member: Member, songs: Song[]): { entries: string[] } | AddRefusal {
	if (songs.length === 0) return { entries: [] };
	if (party.access !== 'add') return 'closed';
	if (party.additions.length + songs.length > MAX_ADDED) return 'party_full';
	if (party.additions.filter((addition) => addition.by === member).length + songs.length > MAX_ADDED_PER_MEMBER) return 'member_full';
	const additions = songs.map((song): Addition => ({ id: randomUUID(), seq: ++party.seq, song, by: member, withdrawn: false }));
	party.additions.push(...additions);
	for (const addition of additions) toHost(party, 'add', eventOf(addition));
	announceQueue(party);
	return { entries: additions.map((addition) => addition.id) };
}

/**
 * Takes back an addition, for the member who made it. One the host's browser
 * has not taken is dropped here. One in the host's queue is removed by the
 * host's browser, told now and again when its stream next opens.
 */
export function withdraw(token: string, viewer: AuthenticatedSession, entry: string): boolean {
	const party = behind(token);
	if (!party || standing(party, viewer) !== 'member') return false;
	return withdrawFor(party, viewer.account.id, entry);
}

function withdrawFor(party: Party, accountId: string, entry: string): boolean {
	const addition = party.additions.find((candidate) => candidate.id === entry && candidate.by.accountId === accountId);
	if (!addition) return false;
	if (addition.seq > party.applied) {
		party.additions = party.additions.filter((candidate) => candidate !== addition);
		announceQueue(party);
	} else {
		addition.withdrawn = true;
		toHost(party, 'remove', { entry: addition.id });
	}
	return true;
}

/**
 * Removes a member from the party this session hosts. Every stream the account
 * has open ends, joined or not, its additions the host's browser has not taken
 * are dropped, and it is refused for the rest of the party. Tracks already in
 * the host's queue stay for the host to remove.
 */
export function removeMember(session: AuthenticatedSession, memberId: string): boolean {
	const party = live(bySession.get(session.handle));
	if (!party) return false;
	const member = [...party.members.values()].find((candidate) => candidate.id === memberId);
	if (!member) return false;
	party.members.delete(member.accountId);
	party.removed.add(member.accountId);
	party.additions = party.additions.filter((addition) => addition.by !== member || addition.seq <= party.applied);
	for (const listener of [...party.listeners.values()]) {
		if ((listener.account !== member.accountId && listener.member !== member.accountId) || listener.host) continue;
		party.listeners.delete(listener.id);
		listener.send('removed', {});
		listener.close();
	}
	announceCount(party);
	announceMembers(party);
	announceQueue(party);
	return true;
}

/*
 * Guests: visitors without an account on the host's music server who join
 * under a name of their choosing. The routes under `together/[token]/guest`
 * and `together/[token]/library` use these; `together-guests.ts` has why.
 *
 * A guest is known by a random key its browser keeps in a cookie for the
 * party's path. The key's digest is the guest's place in `members` (prefixed
 * `guest:`, which no account id starts with), so a reload keeps the name and
 * the additions, and a guest the host removed stays removed while the browser
 * keeps the cookie. A guest is a convenience among friends, not an identity:
 * a visitor who clears the cookie comes back as a new guest.
 */

/** Guests one party holds at most, besides the accounts. */
const MAX_GUESTS = 50;
export const GUEST_NAME_MAX = 32;
/** A guest's look-ups in the host's library, per window. */
const BROWSE_WINDOW_MS = 60_000;
const BROWSE_PER_WINDOW = 120;

const guestKeyOf = (key: string) => `guest:${shareDigest(`together-guest:${key}`)}`;

/** The name as it is shown: no control characters, spaces collapsed, at most `GUEST_NAME_MAX` characters. */
export function guestName(raw: unknown): string | null {
	if (typeof raw !== 'string') return null;
	// eslint-disable-next-line no-control-regex
	const name = [
		...raw
			.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, '')
			.replace(/\s+/g, ' ')
			.trim()
	]
		.slice(0, GUEST_NAME_MAX)
		.join('')
		.trim();
	return name.length > 0 ? name : null;
}

/** Sets what the people with the link may do, for the party this session hosts. Null without one. */
export function setAccess(session: AuthenticatedSession, access: PartyAccessMode): PartyView | null {
	const party = live(bySession.get(session.handle));
	if (!party) return null;
	if (party.access !== access) {
		party.access = access;
		broadcast(party, 'access', { access });
	}
	return view(party);
}

/**
 * Makes a visitor's stream a guest's, under the name given. `key` is the
 * guest's from an earlier join, or null for a new guest; the key to keep is
 * returned. `unknown` without such a stream, `refused` for the host's own
 * stream, an account that joins as a member instead, a guest the host removed,
 * or a party with `MAX_GUESTS` guests.
 */
export function joinAsGuest(
	token: string,
	listenerId: string,
	viewer: AuthenticatedSession | null,
	key: string | null,
	name: string
): { member: MemberView; key: string } | 'unknown' | 'refused' {
	const party = behind(token);
	const listener = party?.listeners.get(listenerId);
	if (!party || !listener || listener.host || listener.account !== (viewer?.account.id ?? null)) return 'unknown';
	if (standing(party, viewer) !== 'listener') return 'refused';
	let held = key && key.length <= 64 ? key : null;
	let member = held ? party.members.get(guestKeyOf(held)) : undefined;
	if (held && party.removed.has(guestKeyOf(held))) return 'refused';
	if (!member) {
		const guests = [...party.members.values()].filter((candidate) => candidate.guest).length;
		if (guests >= MAX_GUESTS) return 'refused';
		held = held ?? randomBytes(24).toString('base64url');
		member = {
			id: randomUUID(),
			accountId: guestKeyOf(held),
			name,
			guest: true,
			lastAdd: 0,
			browsing: { since: 0, count: 0 }
		};
		party.members.set(member.accountId, member);
	}
	member.name = name;
	listener.member = member.accountId;
	announceMembers(party);
	announceQueue(party);
	return {
		member: { id: member.id, name: member.name, guest: true },
		key: held as string
	};
}

function guestOf(party: Party, key: string | null): Member | undefined {
	if (!key || key.length > 64) return undefined;
	const id = guestKeyOf(key);
	if (party.removed.has(id)) return undefined;
	return party.members.get(id);
}

export type GuestRefusal = 'unknown' | 'not_guest' | 'not_member' | 'closed' | 'limited';

function browseMember(
	party: Party,
	member: Member
): { accountId: string; session: string; backend: Party['backend'] } | 'closed' | 'limited' {
	if (party.access !== 'add') return 'closed';
	const now = Date.now();
	if (now - member.browsing.since > BROWSE_WINDOW_MS) member.browsing = { since: now, count: 0 };
	if (member.browsing.count >= BROWSE_PER_WINDOW) return 'limited';
	member.browsing.count += 1;
	return { accountId: party.accountId, session: party.session, backend: party.backend };
}

/**
 * Whether a guest may look in the host's library now, and as whom: the host's
 * account and session. Only while the host lets the party add (`access`), and
 * `BROWSE_PER_WINDOW` look-ups a minute.
 */
export function guestBrowse(token: string, key: string | null): { accountId: string; session: string; backend: Party['backend'] } | GuestRefusal {
	const party = behind(token);
	if (!party) return 'unknown';
	const member = guestOf(party, key);
	if (!member) return 'not_guest';
	return browseMember(party, member);
}

/** Whether a joined account may look through the host's library. */
export function memberBrowse(
	token: string,
	viewer: AuthenticatedSession
): { accountId: string; session: string; backend: Party['backend'] } | GuestRefusal {
	const party = behind(token);
	if (!party) return 'unknown';
	const member = memberOf(party, viewer);
	if (!member) return 'not_member';
	return browseMember(party, member);
}

/** Checks a joined participant's artwork request without charging the list-query limit. */
export function partyLibraryAccess(
	token: string,
	viewer: AuthenticatedSession | null,
	key: string | null
): { accountId: string; session: string; backend: Party['backend'] } | GuestRefusal {
	const party = behind(token);
	if (!party) return 'unknown';
	const member = (viewer && memberOf(party, viewer)) || guestOf(party, key);
	if (!member) return viewer ? 'not_member' : 'not_guest';
	if (party.access !== 'add') return 'closed';
	return { accountId: party.accountId, session: party.session, backend: party.backend };
}

/** As `admit`, for a guest. */
export function admitGuest(token: string, key: string | null): { accountId: string; session: string; backend: Party['backend'] } | AddRefusal {
	const party = behind(token);
	if (!party) return 'unknown';
	const member = guestOf(party, key);
	if (!member) return 'not_member';
	const admitted = admitMember(party, member);
	return typeof admitted === 'string' ? admitted : { ...admitted, backend: party.backend };
}

/** As `enqueue`, for a guest: the track as the host's account reads it. */
export function enqueueGuest(token: string, key: string | null, song: Song): { entry: string } | AddRefusal {
	const party = behind(token);
	if (!party) return 'unknown';
	const member = guestOf(party, key);
	if (!member) return 'not_member';
	return enqueueFor(party, member, song);
}

/** As `withdraw`, for a guest. */
export function withdrawGuest(token: string, key: string | null, entry: string): boolean {
	const party = behind(token);
	if (!party) return false;
	const member = guestOf(party, key);
	return !!member && withdrawFor(party, member.accountId, entry);
}
