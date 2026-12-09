import { Transform, type TransformCallback } from 'node:stream';

/** Strip ICY's length-prefixed metadata blocks from an audio stream. */
export class IcyMetadata extends Transform {
	private audioLeft: number;
	private metadataLeft = 0;
	private chunks: Buffer[] = [];
	private interval: number;
	private onTitle: (title: string) => void;

	constructor(interval: number, onTitle: (title: string) => void) {
		super();
		this.interval = interval;
		this.onTitle = onTitle;
		this.audioLeft = interval;
	}

	_transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback) {
		let offset = 0;
		while (offset < chunk.length) {
			if (this.audioLeft > 0) {
				const end = Math.min(chunk.length, offset + this.audioLeft);
				this.push(chunk.subarray(offset, end));
				this.audioLeft -= end - offset;
				offset = end;
			} else if (this.metadataLeft === 0) {
				this.metadataLeft = chunk[offset++] * 16;
				if (this.metadataLeft === 0) this.audioLeft = this.interval;
			} else {
				const end = Math.min(chunk.length, offset + this.metadataLeft);
				this.chunks.push(chunk.subarray(offset, end));
				this.metadataLeft -= end - offset;
				offset = end;
				if (this.metadataLeft === 0) {
					const bytes = Buffer.concat(this.chunks);
					this.chunks = [];
					let text: string;
					try {
						text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
					} catch {
						text = new TextDecoder('windows-1252').decode(bytes);
					}
					const title = /(?:^|;)\s*StreamTitle='((?:\\.|[^'])*)'\s*;/i.exec(text);
					if (title) this.onTitle(title[1].replace(/\\(['\\])/g, '$1').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 1024));
					this.audioLeft = this.interval;
				}
			}
		}
		done();
	}
}
