import { Api } from "@/wab/client/api";
import { AppCtx } from "@/wab/client/app-ctx";
import {
  ContentEntryFormContext,
  deriveFormItemPropsFromField,
  renderEntryField,
  renderMaybeLocalizedInput,
} from "@/wab/client/components/cms/CmsInputs";
import { AppCtxContext } from "@/wab/client/contexts/AppContexts";
import { HistoryProvider } from "@/wab/client/route/HistoryProvider";
import {
  ApiCmsDatabase,
  ApiCmsTable,
  ApiCmseRow,
  CmsDatabaseId,
  CmsFieldMeta,
  CmsMetaType,
  CmsRowId,
  CmsTableId,
} from "@/wab/shared/ApiSchema";
import type { Meta, StoryObj } from "@storybook/react";
import type { ByRoleMatcher } from "@testing-library/react";
import { Form } from "antd";
import { createMemoryHistory } from "history";
import * as React from "react";
import { expect, userEvent, within } from "storybook/test";
import { SWRConfig } from "swr";

const authorsTable = {
  id: "authors" as CmsTableId,
  identifier: "authors",
  name: "Authors",
  schema: {
    fields: [mkField({ type: CmsMetaType.TEXT, identifier: "name" })],
  },
  description: null,
  settings: null,
  isArchived: null,
} as ApiCmsTable;

const database = {
  id: "db" as CmsDatabaseId,
  name: "Blog",
  tables: [authorsTable],
} as ApiCmsDatabase;

const authorRows: Partial<ApiCmseRow>[] = [
  { id: "ada" as CmsRowId, identifier: "Ada Lovelace" },
  { id: "alan" as CmsRowId, identifier: "Alan Turing" },
];

const fakeApi: Partial<Api> = {
  getCmsDatabase: async () => database,
  // @ts-expect-error: partial fake
  listCmsRows: async () => authorRows,
};

const fakeAppCtx: Partial<AppCtx> = {
  // @ts-expect-error: partial fake
  api: fakeApi,
};

function mkField<T extends CmsFieldMeta["type"]>(
  props: { type: T; identifier: string } & Partial<CmsFieldMeta>,
): CmsFieldMeta {
  return {
    name: "",
    helperText: "",
    required: false,
    hidden: false,
    localized: false,
    unique: false,
    defaultValueByLocale: {},
    ...props,
  } as CmsFieldMeta;
}

function CmsField({
  field,
  locales = [],
}: {
  field: CmsFieldMeta;
  locales?: string[];
}) {
  const history = React.useMemo(() => createMemoryHistory(), []);
  return (
    <SWRConfig value={{ provider: () => new Map() }}>
      <AppCtxContext.Provider value={fakeAppCtx as AppCtx}>
        <HistoryProvider history={history}>
          <Form layout="vertical" style={{ width: 400 }}>
            <ContentEntryFormContext.Provider
              value={{
                disabled: false,
                typeMeta: field,
                database,
                name: [field.identifier],
              }}
            >
              {renderMaybeLocalizedInput({
                databaseId: database.id,
                fieldPath: [],
                localized: field.localized,
                locales,
                children: renderEntryField(field.type),
                fieldPathSuffix: [field.identifier],
                formItemProps: deriveFormItemPropsFromField(field),
                typeName: field.type,
              })}
            </ContentEntryFormContext.Provider>
          </Form>
        </HistoryProvider>
      </AppCtxContext.Provider>
    </SWRConfig>
  );
}

export default {
  component: CmsField,
} as Meta<typeof CmsField>;

type Story = StoryObj<typeof CmsField>;

async function expectInputNamed(
  canvasElement: HTMLElement,
  role: ByRoleMatcher,
  name: string,
) {
  await expect(
    await within(canvasElement).findByRole(role, { name }),
  ).toBeInTheDocument();
}

export const TextField: Story = {
  args: {
    field: mkField({ type: CmsMetaType.TEXT, identifier: "title" }),
  },
  play: ({ canvasElement }) =>
    expectInputNamed(canvasElement, "textbox", "Title"),
};

export const LongTextField: Story = {
  args: {
    field: mkField({ type: CmsMetaType.LONG_TEXT, identifier: "summary" }),
  },
  play: ({ canvasElement }) =>
    expectInputNamed(canvasElement, "textbox", "Summary"),
};

export const NumberField: Story = {
  args: {
    field: mkField({ type: CmsMetaType.NUMBER, identifier: "readingMinutes" }),
  },
  play: ({ canvasElement }) =>
    expectInputNamed(canvasElement, "spinbutton", "ReadingMinutes"),
};

export const BooleanField: Story = {
  args: {
    field: mkField({
      type: CmsMetaType.BOOLEAN,
      identifier: "featured",
      label: "Featured",
    }),
  },
  play: ({ canvasElement }) =>
    expectInputNamed(canvasElement, "switch", "Featured"),
};

export const DateTimeField: Story = {
  args: {
    field: mkField({
      type: CmsMetaType.DATE_TIME,
      identifier: "publishTime",
      label: "Publish time",
    }),
  },
  play: ({ canvasElement }) =>
    expectInputNamed(canvasElement, "group", "Publish time"),
};

export const LocalizedDateTimeField: Story = {
  args: {
    field: mkField({
      type: CmsMetaType.DATE_TIME,
      identifier: "publishTime",
      label: "Publish time",
      localized: true,
    }),
    locales: ["fr"],
  },
  play: async ({ canvasElement }) => {
    await expectInputNamed(
      canvasElement,
      "group",
      "Publish time Locale: Default",
    );
    await expectInputNamed(canvasElement, "group", "Publish time fr");
  },
};

export const LocalizedTextField: Story = {
  args: {
    field: mkField({
      type: CmsMetaType.TEXT,
      identifier: "title",
      localized: true,
    }),
    locales: ["fr"],
  },
  play: async ({ canvasElement }) => {
    await expectInputNamed(canvasElement, "textbox", "Title Locale: Default");
    await expectInputNamed(canvasElement, "textbox", "Title fr");
  },
};

export const ImageField: Story = {
  args: {
    field: mkField({
      type: CmsMetaType.IMAGE,
      identifier: "coverImage",
      label: "Cover image",
    }),
  },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByLabelText("Cover image"),
    ).toHaveAttribute("type", "file");
  },
};

export const FileField: Story = {
  args: {
    field: mkField({
      type: CmsMetaType.FILE,
      identifier: "attachment",
      label: "Attachment",
    }),
  },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByLabelText("Attachment"),
    ).toHaveAttribute("type", "file");
  },
};

export const ColorField: Story = {
  args: {
    field: mkField({
      type: CmsMetaType.COLOR,
      identifier: "accentColor",
      label: "Accent color",
    }),
  },
  play: ({ canvasElement }) =>
    expectInputNamed(canvasElement, "group", "Accent color"),
};

export const RichTextField: Story = {
  args: {
    field: mkField({ type: CmsMetaType.RICH_TEXT, identifier: "body" }),
  },
  play: ({ canvasElement }) => expectInputNamed(canvasElement, "group", "Body"),
};

export const EnumField: Story = {
  args: {
    field: mkField({
      type: CmsMetaType.ENUM,
      identifier: "category",
      options: ["News", "Tutorial"],
    }),
  },
  play: ({ canvasElement }) =>
    expectInputNamed(canvasElement, "button", "Category"),
};

export const RefField: Story = {
  args: {
    field: mkField({
      type: CmsMetaType.REF,
      identifier: "author",
      tableId: authorsTable.id,
    }),
  },
  play: ({ canvasElement }) =>
    expectInputNamed(canvasElement, "combobox", "Author"),
};

export const ObjectField: Story = {
  args: {
    field: mkField({
      type: CmsMetaType.OBJECT,
      identifier: "seo",
      label: "SEO",
      fields: [
        mkField({ type: CmsMetaType.TEXT, identifier: "metaTitle" }),
        mkField({
          type: CmsMetaType.DATE_TIME,
          identifier: "lastReviewed",
          label: "Last reviewed",
        }),
      ],
    }),
  },
  play: async ({ canvasElement }) => {
    await expectInputNamed(canvasElement, "textbox", "SEO MetaTitle");
    await expectInputNamed(canvasElement, "group", "SEO Last reviewed");
  },
};

export const ListField: Story = {
  args: {
    field: mkField({
      type: CmsMetaType.LIST,
      identifier: "links",
      fields: [
        mkField({ type: CmsMetaType.TEXT, identifier: "url", label: "URL" }),
      ],
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Add item" }));
    await userEvent.click(
      await canvas.findByRole("button", { expanded: false }),
    );
    await expectInputNamed(canvasElement, "textbox", "URL");
  },
};
