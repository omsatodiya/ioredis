import { createHash } from "crypto";
import Command from "./Command";
import asCallback from "standard-as-callback";
import { Callback } from "./types";
export default class Script {
  private sha: string;
  private Command: (new (...args: any[]) => Command) & {
    transformArguments(args: any[]): any[];
  };

  constructor(
    private lua: string,
    private numberOfKeys: number | null = null,
    private keyPrefix: string = "",
    private readOnly: boolean = false,
    name?: string
  ) {
    this.sha = createHash("sha1").update(lua).digest("hex");

    const sha = this.sha;
    const socketHasScriptLoaded = new WeakSet();
    this.Command = class CustomScriptCommand extends Command {
      /**
       * Apply the argument transformer registered under the script name to
       * the caller's arguments, before the SHA and key count are added.
       */
      static transformArguments(args: any[]): any[] {
        const transformer = name && Command._transformer.argument[name];
        return transformer ? transformer(args) : args;
      }

      /**
       * A transformer registered under the script name was already applied to
       * the caller's arguments in `execute`, so skip one registered under
       * EVAL/EVALSHA instead of applying both.
       */
      protected get argumentTransformer() {
        return name && Command._transformer.argument[name]
          ? undefined
          : super.argumentTransformer;
      }

      /**
       * Use the script name when a reply transformer is registered under it,
       * so one registered under EVAL/EVALSHA keeps working otherwise.
       */
      protected get transformerName(): string {
        return name && Command._transformer.reply[name] ? name : this.name;
      }

      toWritable(socket: object): string | Buffer {
        const origReject = this.reject;
        this.reject = (err) => {
          if (err.message.indexOf("NOSCRIPT") !== -1) {
            socketHasScriptLoaded.delete(socket);
          }
          origReject.call(this, err);
        };

        if (!socketHasScriptLoaded.has(socket)) {
          socketHasScriptLoaded.add(socket);
          this.name = "eval";
          this.args[0] = lua;
        } else if (this.name === "eval") {
          this.name = "evalsha";
          this.args[0] = sha;
        }
        return super.toWritable(socket);
      }
    };
  }

  execute(container: any, args: any[], options: any, callback?: Callback) {
    args = this.Command.transformArguments(args);
    if (typeof this.numberOfKeys === "number") {
      args.unshift(this.numberOfKeys);
    }
    if (this.keyPrefix) {
      options.keyPrefix = this.keyPrefix;
    }
    if (this.readOnly) {
      options.readOnly = true;
    }

    const evalsha = new this.Command("evalsha", [this.sha, ...args], options);

    evalsha.promise = evalsha.promise.catch((err: Error) => {
      if (err.message.indexOf("NOSCRIPT") === -1) {
        throw err;
      }

      // Resend the same custom evalsha command that gets transformed
      // to an eval in case it's not loaded yet on the connection.
      const resend = new this.Command("evalsha", [this.sha, ...args], options);

      const client = container.isPipeline ? container.redis : container;
      return client.sendCommand(resend);
    });

    asCallback(evalsha.promise, callback);
    return container.sendCommand(evalsha);
  }
}
