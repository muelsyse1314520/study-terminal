import type { LearningItem, Question } from "./learning-types";
import type { Anchor } from "./types";
import { LearningText } from "./LearningContent";
export function QuestionInput({
  item,
  value,
  disabled,
  onChange,
  locate,
}: {
  item: LearningItem;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  locate: (a: Anchor) => void;
}) {
  const q = item.payload as Question;
  return (
    <fieldset disabled={disabled}>
      <legend>你的答案</legend>
      {q.type === "short" ? (
        <textarea
          aria-label="简答作答"
          value={value}
          maxLength={12000}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        (q.type === "single" ? q.options : ["正确", "错误"]).map((text, i) => {
          const v =
            q.type === "single" ? String(i) : i === 0 ? "true" : "false";
          return (
            <label className="answer-choice" key={v}>
              <input
                type="radio"
                name={"answer-" + item.id}
                value={v}
                checked={value === v}
                onChange={() => onChange(v)}
              />
              <LearningText
                item={item}
                locate={locate}
                text={
                  (q.type === "single"
                    ? String.fromCharCode(65 + i) + ". "
                    : "") + text
                }
              />
            </label>
          );
        })
      )}
    </fieldset>
  );
}
