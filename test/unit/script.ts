import { expect } from "chai";
import Redis from "../../lib/Redis";
import Command from "../../lib/Command";
import MockServer from "../helpers/mock_server";

describe("Script", () => {
  describe("transformers registered under the script name", () => {
    const transformers = (Command as any)._transformer;

    afterEach(() => {
      delete transformers.argument.transformedScript;
      delete transformers.reply.transformedScript;
      delete transformers.reply.eval;
      delete transformers.argument.evalsha;
    });

    it("applies the reply transformer", async () => {
      new MockServer(30000, (argv) => {
        if (argv[0] === "eval" || argv[0] === "evalsha") return "raw";
      });
      const redis = new Redis(30000, { enableReadyCheck: false });
      redis.defineCommand("transformedScript", {
        numberOfKeys: 0,
        lua: "return 'raw'",
      });
      Command.setReplyTransformer(
        "transformedScript",
        (reply) => `transformed:${reply}`
      );

      expect(await (redis as any).transformedScript()).to.equal(
        "transformed:raw"
      );
      redis.disconnect();
    });

    it("applies the argument transformer", async () => {
      let received: string[] = [];
      new MockServer(30000, (argv) => {
        if (argv[0] === "eval" || argv[0] === "evalsha") {
          received = argv.slice(3);
          return "ok";
        }
      });
      const redis = new Redis(30000, { enableReadyCheck: false });
      redis.defineCommand("transformedScript", {
        numberOfKeys: 0,
        lua: "return 'ok'",
      });
      Command.setArgumentTransformer("transformedScript", (args) =>
        args.map((arg) => `${arg}!`)
      );

      await (redis as any).transformedScript("a", "b");
      expect(received).to.eql(["a!", "b!"]);
      redis.disconnect();
    });

    it("transforms arguments once when EVALSHA falls back to EVAL", async () => {
      const received: string[][] = [];
      new MockServer(30000, (argv) => {
        if (argv[0] === "evalsha" && received.length === 1) {
          received.push(argv.slice(3));
          return new Error("NOSCRIPT No matching script.");
        }
        if (argv[0] === "eval" || argv[0] === "evalsha") {
          received.push(argv.slice(3));
          return "ok";
        }
      });
      const redis = new Redis(30000, { enableReadyCheck: false });
      redis.defineCommand("transformedScript", {
        numberOfKeys: 0,
        lua: "return 'ok'",
      });
      Command.setArgumentTransformer("transformedScript", (args) =>
        args.map((arg) => `${arg}!`)
      );

      await (redis as any).transformedScript("a");
      await (redis as any).transformedScript("b");
      expect(received).to.eql([["a!"], ["b!"], ["b!"]]);
      redis.disconnect();
    });

    it("applies both transformers in a pipeline and to the Buffer variant", async () => {
      const received: string[][] = [];
      new MockServer(30000, (argv) => {
        if (argv[0] === "eval" || argv[0] === "evalsha") {
          received.push(argv.slice(3));
          return "raw";
        }
      });
      const redis = new Redis(30000, { enableReadyCheck: false });
      redis.defineCommand("transformedScript", {
        numberOfKeys: 0,
        lua: "return 'raw'",
      });
      Command.setArgumentTransformer("transformedScript", (args) =>
        args.map((arg) => `${arg}!`)
      );
      Command.setReplyTransformer("transformedScript", (reply) =>
        Buffer.isBuffer(reply) ? `buffer:${reply}` : `transformed:${reply}`
      );

      const results = await (redis.pipeline() as any)
        .transformedScript("a")
        .transformedScriptBuffer("b")
        .exec();
      expect(results).to.eql([
        [null, "transformed:raw"],
        [null, "buffer:raw"],
      ]);
      expect(received).to.eql([["a!"], ["b!"]]);
      redis.disconnect();
    });

    it("leaves scripts without registered transformers unchanged", async () => {
      let received: string[] = [];
      new MockServer(30000, (argv) => {
        if (argv[0] === "eval" || argv[0] === "evalsha") {
          received = argv.slice(3);
          return "raw";
        }
      });
      const redis = new Redis(30000, { enableReadyCheck: false });
      redis.defineCommand("plainScript", {
        numberOfKeys: 0,
        lua: "return 'raw'",
      });

      expect(await (redis as any).plainScript("a")).to.equal("raw");
      expect(received).to.eql(["a"]);
      redis.disconnect();
    });

    it("prefers transformers registered under the script name over EVAL/EVALSHA", async () => {
      let received: string[] = [];
      new MockServer(30000, (argv) => {
        if (argv[0] === "eval" || argv[0] === "evalsha") {
          received = argv.slice(3);
          return "raw";
        }
      });
      const redis = new Redis(30000, { enableReadyCheck: false });
      redis.defineCommand("transformedScript", {
        numberOfKeys: 0,
        lua: "return 'raw'",
      });
      Command.setArgumentTransformer("evalsha", (args) =>
        args.map((arg) => `${arg}?`)
      );
      Command.setArgumentTransformer("transformedScript", (args) =>
        args.map((arg) => `${arg}!`)
      );
      Command.setReplyTransformer("eval", (reply) => `eval:${reply}`);
      Command.setReplyTransformer(
        "transformedScript",
        (reply) => `transformed:${reply}`
      );

      expect(await (redis as any).transformedScript("a")).to.equal(
        "transformed:raw"
      );
      expect(received).to.eql(["a!"]);
      redis.disconnect();
    });

    it("keeps a reply transformer registered under EVAL working", async () => {
      new MockServer(30000, (argv) => {
        if (argv[0] === "eval") return "raw";
      });
      const redis = new Redis(30000, { enableReadyCheck: false });
      redis.defineCommand("plainScript", {
        numberOfKeys: 0,
        lua: "return 'raw'",
      });
      Command.setReplyTransformer("eval", (reply) => `eval:${reply}`);

      expect(await (redis as any).plainScript()).to.equal("eval:raw");
      redis.disconnect();
    });
  });
});
